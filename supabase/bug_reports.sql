-- 한알한알 오류 제보: 사용자는 쓰기만 할 수 있고, 관리자만 읽고 '해결' 표시를 해요.
-- 스크린샷은 앱에서 작게 줄인 JPEG 를 data URL 글자로 넣어요(1.5MB 이하).
create table if not exists public.bug_reports (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text check (char_length(name) <= 40),
  body       text not null check (char_length(body) between 1 and 2000),
  shot       text check (shot is null or (shot like 'data:image/%' and char_length(shot) <= 1500000)),
  screen     text check (char_length(screen) <= 300),
  device     text check (char_length(device) <= 600),
  created_at timestamptz not null default now(),
  done       boolean not null default false,
  done_at    timestamptz
);
create index if not exists bug_reports_created_idx on public.bug_reports(created_at desc);
create index if not exists bug_reports_user_idx on public.bug_reports(user_id);
alter table public.bug_reports enable row level security;

drop policy if exists "bug_reports: 본인 쓰기" on public.bug_reports;
drop policy if exists "bug_reports: 관리자 읽기" on public.bug_reports;
drop policy if exists "bug_reports: 관리자 해결 표시" on public.bug_reports;
create policy "bug_reports: 본인 쓰기" on public.bug_reports for insert to authenticated
  with check (user_id = (select auth.uid()) and done = false);
create policy "bug_reports: 관리자 읽기" on public.bug_reports for select to authenticated
  using (public.is_admin());
create policy "bug_reports: 관리자 해결 표시" on public.bug_reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on public.bug_reports from anon, authenticated;
grant insert (name, body, shot, screen, device) on public.bug_reports to authenticated;
grant select on public.bug_reports to authenticated;
grant update (done, done_at) on public.bug_reports to authenticated;

-- 한 사람이 하루에 너무 많이 보내지 못하게 (20개까지)
create or replace function public.bug_reports_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.bug_reports where user_id = new.user_id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'too_many_reports' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.bug_reports_limit() from public, anon, authenticated;
drop trigger if exists bug_reports_limit on public.bug_reports;
create trigger bug_reports_limit before insert on public.bug_reports
  for each row execute function public.bug_reports_limit();
