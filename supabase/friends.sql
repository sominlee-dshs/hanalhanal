-- 한알한알 친구 기능: 친구끼리는 포도 진행(오늘 채웠는지, 포도알 수)만 보여요. 일기와 할 일 내용은 안 보여요.

-- 1) 친구에게 보여 줄 내 포도 요약 (한 사람당 한 줄)
create table if not exists public.buddies (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  code       text not null unique,
  day        date,
  day_rate   int  not null default 0 check (day_rate between 0 and 100),
  day_ok     boolean not null default false,
  grapes     int  not null default 0 check (grapes >= 0),
  bunch      int  not null default 0 check (bunch >= 0),
  size       int  not null default 15 check (size between 1 and 100),
  streak     int  not null default 0 check (streak >= 0),
  ok_days    date[] not null default '{}' check (cardinality(ok_days) <= 400),
  updated_at timestamptz not null default now()
);

-- 초대 코드: 헷갈리는 글자(0 O 1 I L)를 뺀 6글자
create or replace function public.new_invite_code() returns text
language plpgsql volatile security definer set search_path = public as $$
declare abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; c text; i int;
begin
  loop
    c := '';
    for i in 1..6 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    exit when not exists (select 1 from public.buddies where code = c);
  end loop;
  return c;
end $$;
alter table public.buddies alter column code set default public.new_invite_code();

-- 2) 친구 관계 (양쪽 방향으로 한 줄씩)
create table if not exists public.friends (
  user_id    uuid not null references auth.users(id) on delete cascade,
  friend_id  uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
create index if not exists friends_friend_idx on public.friends(friend_id);

-- 3) 응원 (친구에게 하루 한 번)
create table if not exists public.cheers (
  id         bigint generated always as identity primary key,
  from_id    uuid not null references auth.users(id) on delete cascade,
  to_id      uuid not null references auth.users(id) on delete cascade,
  day        date not null default (now() at time zone 'Asia/Seoul')::date,
  created_at timestamptz not null default now(),
  seen       boolean not null default false,
  unique (from_id, to_id, day)
);
create index if not exists cheers_to_idx on public.cheers(to_id, seen);

alter table public.buddies enable row level security;
alter table public.friends enable row level security;
alter table public.cheers  enable row level security;

create or replace function public.is_friend(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friends where user_id = auth.uid() and friend_id = other);
$$;

drop policy if exists "buddies: 본인·친구·관리자 읽기" on public.buddies;
drop policy if exists "buddies: 본인 쓰기" on public.buddies;
drop policy if exists "buddies: 본인 고치기" on public.buddies;
create policy "buddies: 본인·친구·관리자 읽기" on public.buddies for select to authenticated
  using (user_id = (select auth.uid()) or public.is_friend(user_id) or public.is_admin());
create policy "buddies: 본인 쓰기" on public.buddies for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "buddies: 본인 고치기" on public.buddies for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "friends: 내 친구 목록" on public.friends;
create policy "friends: 내 친구 목록" on public.friends for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "cheers: 주고받은 응원" on public.cheers;
create policy "cheers: 주고받은 응원" on public.cheers for select to authenticated
  using (to_id = (select auth.uid()) or from_id = (select auth.uid()));

-- 직접 쓰기는 요약 칸만 (코드는 서버가 정해요). 친구 맺기·응원은 아래 함수로만.
revoke all on public.buddies, public.friends, public.cheers from anon, authenticated;
grant select on public.buddies, public.friends, public.cheers to authenticated;
grant insert (user_id, name, day, day_rate, day_ok, grapes, bunch, size, streak, ok_days, updated_at),
      update (name, day, day_rate, day_ok, grapes, bunch, size, streak, ok_days, updated_at)
  on public.buddies to authenticated;
-- 사이트는 upsert(on_conflict=user_id)로 저장해서 user_id 고치기 권한도 필요해요 (RLS가 본인 것만 허락)
grant update (user_id) on public.buddies to authenticated;

-- 초대 링크를 연 사람에게 보여 줄 초대한 사람 이름 (로그인 전에도)
create or replace function public.invite_name(p_code text) returns text
language sql stable security definer set search_path = public as $$
  select name from public.buddies where code = upper(trim(p_code));
$$;

-- 초대 코드로 친구 맺기. 결과: 친구 이름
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
  return json_build_object('ok', true, 'already', false, 'name', f.name, 'id', f.user_id);
end $$;

create or replace function public.remove_friend(p_friend uuid) returns void
language sql volatile security definer set search_path = public as $$
  delete from public.friends where (user_id = auth.uid() and friend_id = p_friend) or (user_id = p_friend and friend_id = auth.uid());
$$;

create or replace function public.send_cheer(p_to uuid) returns json
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_friend(p_to) then return json_build_object('ok', false, 'reason', 'not_friend'); end if;
  insert into public.cheers (from_id, to_id) values (auth.uid(), p_to) on conflict do nothing;
  if not found then return json_build_object('ok', false, 'reason', 'today'); end if;
  return json_build_object('ok', true);
end $$;

-- 아직 안 본 응원을 가져오면서 본 것으로 표시
create or replace function public.take_cheers() returns json
language sql volatile security definer set search_path = public as $$
  with t as (
    update public.cheers c set seen = true where c.to_id = auth.uid() and not c.seen returning c.from_id
  )
  select coalesce(json_agg(distinct b.name), '[]'::json) from t join public.buddies b on b.user_id = t.from_id;
$$;

revoke execute on function public.new_invite_code(), public.is_friend(uuid), public.invite_name(text), public.add_friend(text),
  public.remove_friend(uuid), public.send_cheer(uuid), public.take_cheers() from public, anon;
grant execute on function public.is_friend(uuid), public.add_friend(text), public.remove_friend(uuid),
  public.send_cheer(uuid), public.take_cheers() to authenticated;
grant execute on function public.invite_name(text) to anon, authenticated;
grant execute on function public.new_invite_code() to authenticated;
