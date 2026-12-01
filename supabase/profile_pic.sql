-- 프로필 포동이를 도감 카드에서 골라요 (profile.sql 다음에 실행해요)
-- pic: 도감 카드 id (예: 'umbrella'). 비어 있으면 지금 자란 포동이를 보여 줘요.
alter table public.buddies add column if not exists pic text check (pic ~ '^[a-z]{2,16}$');

create or replace function public.set_profile(p_handle text, p_bio text, p_pic text) returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid();
  h text := lower(trim(both from replace(coalesce(p_handle, ''), '@', '')));
  b text := nullif(left(regexp_replace(trim(coalesce(p_bio, '')), '\s+', ' ', 'g'), 40), '');
  c text := nullif(lower(trim(coalesce(p_pic, ''))), '');
begin
  if me is null then raise exception 'signed_out'; end if;
  if h !~ '^[a-z0-9._]{3,20}$' then return json_build_object('ok', false, 'reason', 'bad'); end if;
  if exists (select 1 from public.buddies where handle = h and user_id <> me) then return json_build_object('ok', false, 'reason', 'taken'); end if;
  if c is not null and c !~ '^[a-z]{2,16}$' then c := null; end if;
  update public.buddies set handle = h, bio = b, pic = c where user_id = me;
  if not found then return json_build_object('ok', false, 'reason', 'no_row'); end if;
  return json_build_object('ok', true, 'handle', h, 'bio', b, 'pic', c);
end $$;
revoke execute on function public.set_profile(text, text, text) from public, anon;
grant execute on function public.set_profile(text, text, text) to authenticated;

-- 프로필·찾기·목록에 소개와 프로필 포동이 담기
create or replace function public.search_people(p_q text) returns json
language sql stable security definer set search_path = public as $$
  with q as (select lower(trim(both from replace(coalesce(p_q, ''), '@', ''))) s)
  select coalesce(json_agg(r order by r.exact desc, r.name), '[]'::json) from (
    select b.user_id, b.name, b.handle, b.stage, b.avatar, b.pic, (lower(b.name) = q.s or b.handle = q.s) as exact,
      (select case when x.accepted then 'following' else 'requested' end from public.follows x
        where x.follower_id = auth.uid() and x.followee_id = b.user_id) as state
    from public.buddies b, q
    where char_length(q.s) >= 1 and (strpos(lower(b.name), q.s) > 0 or strpos(coalesce(b.handle, ''), q.s) = 1)
    order by (lower(b.name) = q.s or b.handle = q.s) desc, b.name
    limit 20
  ) r;
$$;

create or replace function public.profile(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'user_id', b.user_id, 'name', b.name, 'handle', b.handle, 'stage', b.stage, 'avatar', b.avatar, 'pic', b.pic, 'bio', b.bio,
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

create or replace function public.follow_list(p_id uuid, p_kind text) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(r order by r.at desc), '[]'::json) from (
    select b.user_id, b.name, b.handle, b.stage, b.avatar, b.pic, f.created_at as at,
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
