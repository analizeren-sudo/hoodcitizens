-- ============================================================================
-- Hood Citizens — Admin bootstrap
-- ----------------------------------------------------------------------------
-- Run this in the Supabase SQL Editor AFTER you have:
--   1. Run supabase/migrations/20260714_hood_citizens_gtd_system.sql
--   2. Created the admin auth user in Dashboard → Authentication → Users
--      (Email: admin@example.com, "Auto Confirm User" enabled)
--
-- It looks up that user's auth.users id by email and promotes them to admin.
-- The user id is NOT hard-coded — it is resolved from the email at run time.
-- ============================================================================

-- Safety check: make sure the auth user actually exists first.
do $$
declare
  v_count int;
begin
  select count(*) into v_count
  from auth.users
  where lower(email) = lower('admin@example.com');

  if v_count = 0 then
    raise exception
      'No auth user found for admin@example.com. Create the user in Dashboard → Authentication → Users (Auto Confirm enabled) BEFORE running this script.';
  end if;
end;
$$;

-- Promote the user to admin (idempotent).
insert into public.admin_users (user_id, email)
select id, email
from auth.users
where lower(email) = lower('admin@example.com')
on conflict (user_id) do update
  set email = excluded.email;

-- Confirm the result.
select a.user_id, a.email, a.created_at
from public.admin_users a
join auth.users u on u.id = a.user_id
where lower(u.email) = lower('admin@example.com');
