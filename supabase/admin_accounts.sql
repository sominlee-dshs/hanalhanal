-- List app signups for the existing administrator dashboard.
create or replace function public.admin_account_list()
returns table(user_id uuid, name text, created_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select u.id, btrim(u.raw_user_meta_data->>'name'), u.created_at
  from auth.users u
  where public.is_admin()
    and u.email like '%@users.hanalhanal.app'
    and nullif(btrim(u.raw_user_meta_data->>'name'), '') is not null
  order by u.created_at desc;
$$;

revoke all on function public.admin_account_list() from public, anon, authenticated;
grant execute on function public.admin_account_list() to authenticated;
