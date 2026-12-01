-- 포동이 저녁 알림 (웹 푸시). 2026-12-01 에 Claude 가 Supabase 에 직접 적용했어요. 기록용이에요.
-- 비밀 값(vapid_public, vapid_private, push_cron_key)은 Vault 에 들어 있어요. 여기에는 적지 않아요.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.push_subs (
  endpoint   text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  hour       smallint not null default 21 check (hour between 0 and 23), -- 한국 시간
  last_sent  date,                                                        -- 하루 한 번만
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subs_hour on public.push_subs(hour);
create index if not exists push_subs_user on public.push_subs(user_id);
alter table public.push_subs enable row level security;
create policy "push_subs: 본인 읽기" on public.push_subs for select using ((select auth.uid()) = user_id);
grant select on public.push_subs to authenticated;
grant select, insert, update, delete on public.push_subs to service_role;
grant select on public.records to service_role;

create or replace function public.push_save(p_endpoint text, p_p256dh text, p_auth text, p_hour int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'signed_out'; end if;
  if p_hour < 0 or p_hour > 23 then raise exception 'bad hour'; end if;
  insert into public.push_subs(endpoint, user_id, p256dh, auth, hour)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth, p_hour)
  on conflict (endpoint) do update set
    user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, hour = excluded.hour,
    last_sent = case when push_subs.user_id = excluded.user_id then push_subs.last_sent end,
    updated_at = now();
end $$;
create or replace function public.push_remove(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_subs where endpoint = p_endpoint and user_id = auth.uid();
$$;
create or replace function public.push_secrets()
returns jsonb language sql security definer set search_path = public, vault as $$
  select coalesce(jsonb_object_agg(name, decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets where name in ('vapid_public','vapid_private','push_cron_key');
$$;
revoke all on function public.push_save(text,text,text,int) from public, anon;
revoke all on function public.push_remove(text) from public, anon;
grant execute on function public.push_save(text,text,text,int) to authenticated;
grant execute on function public.push_remove(text) to authenticated;
revoke all on function public.push_secrets() from public, anon, authenticated;
grant execute on function public.push_secrets() to service_role;

-- 매시 정각에 엣지 함수 podong-push 를 불러요 (그 시각을 고른 사람에게만 보내요)
select cron.schedule('podong-push-hourly', '0 * * * *', $cron$
  select net.http_post(
    url := 'https://vpklpvmaxowzipdfzlhj.supabase.co/functions/v1/podong-push',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select decrypted_secret from vault.decrypted_secrets where name='push_cron_key')),
    body := '{"mode":"cron"}'::jsonb, timeout_milliseconds := 60000);
$cron$);
