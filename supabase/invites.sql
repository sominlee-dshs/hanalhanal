-- 한알한알 친구 초대 보상: 내 초대 코드로 새로 가입한 친구가 친구를 맺으면 한 줄씩 기록해요.
-- 초대한 사람은 '친구 포동이'를 선물로 받아요. (기록은 서버가 add_friend 안에서만 남겨요)

create table if not exists public.invites (
  invitee    uuid primary key references auth.users(id) on delete cascade,  -- 한 사람은 한 번만 초대받은 걸로 쳐요
  inviter    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  seen       boolean not null default false,
  check (inviter <> invitee)
);
create index if not exists invites_inviter_idx on public.invites(inviter, seen);

alter table public.invites enable row level security;
drop policy if exists "invites: 내가 초대한 기록" on public.invites;
create policy "invites: 내가 초대한 기록" on public.invites for select to authenticated
  using (inviter = (select auth.uid()) or public.is_admin());
revoke all on public.invites from anon, authenticated;
grant select on public.invites to authenticated;

-- 초대 코드로 친구 맺기. 가입한 지 7일이 안 된 사람이 처음 맺는 거면 초대 기록을 남겨요.
create or replace function public.add_friend(p_code text) returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); f record; n int;
begin
  if me is null then raise exception 'signed_out'; end if;
  select user_id, name into f from public.buddies where code = upper(trim(p_code));
  if f.user_id is null then return json_build_object('ok', false, 'reason', 'not_found'); end if;
  if f.user_id = me then return json_build_object('ok', false, 'reason', 'self'); end if;
  if exists (select 1 from public.friends where user_id = me and friend_id = f.user_id) then
    return json_build_object('ok', true, 'already', true, 'name', f.name, 'id', f.user_id);
  end if;
  select count(*) into n from public.friends where user_id = me;
  if n >= 50 then return json_build_object('ok', false, 'reason', 'full'); end if;
  insert into public.friends (user_id, friend_id) values (me, f.user_id), (f.user_id, me) on conflict do nothing;
  if exists (select 1 from auth.users u where u.id = me and u.created_at > now() - interval '7 days') then
    insert into public.invites (invitee, inviter) values (me, f.user_id) on conflict do nothing;
  end if;
  return json_build_object('ok', true, 'already', false, 'name', f.name, 'id', f.user_id);
end $$;

-- 내 초대 현황: 모두 몇 명인지 + 아직 안 본 친구 이름들 (가져오면서 본 것으로 표시)
create or replace function public.take_invites() returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); total int; fresh json;
begin
  if me is null then raise exception 'signed_out'; end if;
  select count(*) into total from public.invites where inviter = me;
  with t as (
    update public.invites i set seen = true where i.inviter = me and not i.seen returning i.invitee
  )
  select coalesce(json_agg(coalesce(b.name, '친구')), '[]'::json) into fresh from t left join public.buddies b on b.user_id = t.invitee;
  return json_build_object('count', total, 'fresh', fresh);
end $$;

revoke execute on function public.add_friend(text), public.take_invites() from public, anon;
grant execute on function public.add_friend(text), public.take_invites() to authenticated;
