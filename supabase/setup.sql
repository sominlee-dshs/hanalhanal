-- 한알한알 서버 저장 설정. Supabase 대시보드 > SQL Editor 에 통째로 붙여 넣고 Run 하세요.

-- 1) 기록 테이블: 기기(익명 계정) × 이름 하나당 한 줄
create table if not exists public.records (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, name)
);

-- 2) 관리자 목록 (여기 들어 있는 계정만 모든 기록을 볼 수 있어요)
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table public.records enable row level security;
alter table public.admins  enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

drop policy if exists "records: 본인 또는 관리자 읽기" on public.records;
drop policy if exists "records: 본인 쓰기"           on public.records;
drop policy if exists "records: 본인 고치기"         on public.records;
drop policy if exists "admins: 본인 확인"            on public.admins;

create policy "records: 본인 또는 관리자 읽기" on public.records
  for select using (auth.uid() = user_id or public.is_admin());
create policy "records: 본인 쓰기" on public.records
  for insert with check (auth.uid() = user_id);
create policy "records: 본인 고치기" on public.records
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "admins: 본인 확인" on public.admins
  for select using (auth.uid() = user_id);

-- 새 프로젝트는 새 표를 사이트(Data API)에서 못 쓰게 막아 둘 때가 있어서 권한을 열어 줘요
grant usage on schema public to anon, authenticated;
grant select, insert, update on public.records to authenticated;
grant select on public.admins to authenticated;
grant execute on function public.is_admin() to authenticated;

-- Authentication > Sign In / Providers > Email 에서 'Confirm email' 은 꺼 주세요 (이름으로 로그인해서 확인 메일을 받을 곳이 없어요).

-- 3) 관리자 등록: Authentication > Users 에서 소민 님 이메일 계정을 만든 뒤,
--    아래 줄의 이메일을 바꿔서 한 번 더 Run 하세요.
-- insert into public.admins (user_id) select id from auth.users where email = '여기에-이메일' on conflict do nothing;
-- 앱에서 쓰는 이름 계정을 관리자로 만들려면 (예: 이름이 '소민'인 계정):
-- insert into public.admins (user_id) select id from auth.users where raw_user_meta_data->>'name' = '소민' on conflict do nothing;
