-- 한알한알 팔로우 (인스타처럼 팔로우/팔로잉, 상대가 수락해야 팔로우돼요)
-- 모두 @아이디를 정해요. 수락 전에는 이름, 아이디, 포동이 단계, 팔로워/팔로잉 수만 보여요.
-- 수락하면 포도알 수, 송이 수, 도감 수, 오늘 채웠는지도 보여요. 일기와 할 일은 언제나 안 보여요.
-- friends.sql 다음에 실행해요.

-- 1) 프로필에 보여 줄 칸 더하기
alter table public.buddies add column if not exists stage int not null default 0 check (stage between 0 and 9);
alter table public.buddies add column if not exists cards int not null default 1 check (cards between 0 and 999);
grant insert (stage, cards), update (stage, cards) on public.buddies to authenticated;

-- 인스타 아이디처럼 겹치지 않는 아이디 (영어 소문자, 숫자, 점, 밑줄 3~20자). set_handle 로만 정해요
alter table public.buddies add column if not exists handle text;
do $$ begin
  alter table public.buddies add constraint buddies_handle_ok check (handle ~ '^[a-z0-9._]{3,20}$');
exception when duplicate_object then null; end $$;
create unique index if not exists buddies_handle_key on public.buddies(handle);

create or replace function public.set_handle(p_handle text) returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); h text := lower(trim(both from replace(coalesce(p_handle, ''), '@', '')));
begin
  if me is null then raise exception 'signed_out'; end if;
  if h !~ '^[a-z0-9._]{3,20}$' then return json_build_object('ok', false, 'reason', 'bad'); end if;
  if exists (select 1 from public.buddies where handle = h and user_id <> me) then return json_build_object('ok', false, 'reason', 'taken'); end if;
  update public.buddies set handle = h where user_id = me;
  if not found then return json_build_object('ok', false, 'reason', 'no_row'); end if;
  return json_build_object('ok', true, 'handle', h);
end $$;

-- 2) 팔로우 (follower 가 followee 를 팔로우). accepted = false 면 아직 요청 중
create table if not exists public.follows (
  follower_id uuid not null references auth.users(id) on delete cascade,
  followee_id uuid not null references auth.users(id) on delete cascade,
  accepted    boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follows_followee_idx on public.follows(followee_id, accepted);
alter table public.follows enable row level security;

-- 예전 친구 관계는 옮기지 않고 모두 지워요 (모두 팔로우 0 에서 시작)
delete from public.friends;

-- 내가 이 사람을 (수락받고) 팔로우하는지
create or replace function public.i_follow(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.follows where follower_id = auth.uid() and followee_id = other and accepted);
$$;
-- 응원도 수락받은 팔로우일 때만 (send_cheer 가 이 함수를 써요)
create or replace function public.is_friend(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.i_follow(other);
$$;

-- 3) 포도 요약은 본인, 수락받은 팔로워, 관리자만 읽어요
drop policy if exists "buddies: 본인·친구·관리자 읽기" on public.buddies;
drop policy if exists "buddies: 본인·팔로워·관리자 읽기" on public.buddies;
create policy "buddies: 본인·팔로워·관리자 읽기" on public.buddies for select to authenticated
  using (user_id = (select auth.uid()) or public.i_follow(user_id) or public.is_admin());

-- 팔로우 줄은 나와 관련된 것만 직접 읽어요. 쓰기는 아래 함수로만.
drop policy if exists "follows: 내 팔로우" on public.follows;
create policy "follows: 내 팔로우" on public.follows for select to authenticated
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));
revoke all on public.follows from anon, authenticated;
grant select on public.follows to authenticated;

-- 4) 팔로우 요청 / 취소·언팔로우 / 수락 / 거절
create or replace function public.follow(p_id uuid) returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); n int; acc boolean;
begin
  if me is null then raise exception 'signed_out'; end if;
  if p_id = me then return json_build_object('ok', false, 'reason', 'self'); end if;
  if not exists (select 1 from public.buddies where user_id = p_id) then return json_build_object('ok', false, 'reason', 'not_found'); end if;
  select accepted into acc from public.follows where follower_id = me and followee_id = p_id;
  if found then return json_build_object('ok', true, 'state', case when acc then 'following' else 'requested' end); end if;
  select count(*) into n from public.follows where follower_id = me;
  if n >= 500 then return json_build_object('ok', false, 'reason', 'full'); end if;
  insert into public.follows (follower_id, followee_id) values (me, p_id);
  return json_build_object('ok', true, 'state', 'requested');
end $$;

create or replace function public.unfollow(p_id uuid) returns void
language sql volatile security definer set search_path = public as $$
  delete from public.follows where follower_id = auth.uid() and followee_id = p_id;
$$;

create or replace function public.accept_follow(p_id uuid) returns void
language sql volatile security definer set search_path = public as $$
  update public.follows set accepted = true where follower_id = p_id and followee_id = auth.uid();
$$;

-- 거절, 또는 내 팔로워에서 빼기
create or replace function public.remove_follower(p_id uuid) returns void
language sql volatile security definer set search_path = public as $$
  delete from public.follows where follower_id = p_id and followee_id = auth.uid();
$$;

-- 초대 코드(초대장 링크)로 들어오면 서로 팔로우해요 (초대장을 보낸 것 자체가 수락)
create or replace function public.add_friend(p_code text) returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); f record;
begin
  if me is null then raise exception 'signed_out'; end if;
  select user_id, name into f from public.buddies where code = upper(trim(p_code));
  if f.user_id is null then return json_build_object('ok', false, 'reason', 'not_found'); end if;
  if f.user_id = me then return json_build_object('ok', false, 'reason', 'self'); end if;
  if public.i_follow(f.user_id)
     and exists (select 1 from public.follows where follower_id = f.user_id and followee_id = me and accepted) then
    return json_build_object('ok', true, 'already', true, 'name', f.name, 'id', f.user_id);
  end if;
  insert into public.follows (follower_id, followee_id, accepted) values (me, f.user_id, true), (f.user_id, me, true)
    on conflict (follower_id, followee_id) do update set accepted = true;
  return json_build_object('ok', true, 'already', false, 'name', f.name, 'id', f.user_id);
end $$;

-- 5) 이름으로 찾기 (최대 20명). 이름·포동이 단계·내 팔로우 상태만
create or replace function public.search_people(p_q text) returns json
language sql stable security definer set search_path = public as $$
  with q as (select lower(trim(both from replace(coalesce(p_q, ''), '@', ''))) s)
  select coalesce(json_agg(r order by r.exact desc, r.name), '[]'::json) from (
    select b.user_id, b.name, b.handle, b.stage, (lower(b.name) = q.s or b.handle = q.s) as exact,
      (select case when x.accepted then 'following' else 'requested' end from public.follows x
        where x.follower_id = auth.uid() and x.followee_id = b.user_id) as state
    from public.buddies b, q
    where char_length(q.s) >= 1 and (strpos(lower(b.name), q.s) > 0 or strpos(coalesce(b.handle, ''), q.s) = 1)
    order by (lower(b.name) = q.s or b.handle = q.s) desc, b.name
    limit 20
  ) r;
$$;

-- 6) 프로필. 포도 진행은 본인이거나 수락받은 팔로워일 때만 담겨요
create or replace function public.profile(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'user_id', b.user_id, 'name', b.name, 'handle', b.handle, 'stage', b.stage,
    'followers', (select count(*) from public.follows where followee_id = b.user_id and accepted),
    'following', (select count(*) from public.follows where follower_id = b.user_id and accepted),
    'requests',  case when b.user_id = auth.uid() then (select count(*) from public.follows where followee_id = b.user_id and not accepted) end,
    'state', (select case when x.accepted then 'following' else 'requested' end from public.follows x
               where x.follower_id = auth.uid() and x.followee_id = b.user_id),
    'follows_me', exists (select 1 from public.follows where follower_id = b.user_id and followee_id = auth.uid() and accepted),
    'open', v.open,
    'day', case when v.open then b.day end, 'day_rate', case when v.open then b.day_rate end,
    'day_ok', case when v.open then b.day_ok end, 'grapes', case when v.open then b.grapes end,
    'bunch', case when v.open then b.bunch end, 'streak', case when v.open then b.streak end,
    'cards', case when v.open then b.cards end)
  from public.buddies b
  cross join lateral (select (b.user_id = auth.uid() or public.i_follow(b.user_id) or public.is_admin()) as open) v
  where b.user_id = p_id;
$$;

-- 7) 목록. p_kind: 'followers' | 'following' (본인이나 수락받은 팔로워만) | 'requests' (본인만)
create or replace function public.follow_list(p_id uuid, p_kind text) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(r order by r.at desc), '[]'::json) from (
    select b.user_id, b.name, b.handle, b.stage, f.created_at as at,
      (select case when x.accepted then 'following' else 'requested' end from public.follows x
        where x.follower_id = auth.uid() and x.followee_id = b.user_id) as state
    from public.follows f
    join public.buddies b on b.user_id = case when p_kind = 'following' then f.followee_id else f.follower_id end
    where (case when p_kind = 'following' then f.follower_id else f.followee_id end) = p_id
      and f.accepted = (p_kind <> 'requests')
      and (p_id = auth.uid() or (p_kind <> 'requests' and public.i_follow(p_id)))
    limit 500
  ) r;
$$;

revoke execute on function public.set_handle(text) from public, anon;
grant execute on function public.set_handle(text) to authenticated;
revoke execute on function public.i_follow(uuid), public.follow(uuid), public.unfollow(uuid), public.accept_follow(uuid),
  public.remove_follower(uuid), public.search_people(text), public.profile(uuid), public.follow_list(uuid, text) from public, anon;
grant execute on function public.i_follow(uuid), public.follow(uuid), public.unfollow(uuid), public.accept_follow(uuid),
  public.remove_follower(uuid), public.search_people(text), public.profile(uuid), public.follow_list(uuid, text) to authenticated;
