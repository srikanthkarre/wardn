-- Table privileges for signed-in users.
-- New Supabase projects no longer grant the API roles access to new tables
-- automatically, so every table needs an explicit GRANT. RLS policies still
-- decide which rows each user can see or change; these grants only let the
-- `authenticated` role reach the table at all. `anon` gets nothing: all data
-- is behind sign-in.

grant select, update                 on public.profiles      to authenticated;
grant select, update                 on public.organizations to authenticated;
grant select, update, delete         on public.hostels       to authenticated;
grant select, insert, update, delete on public.memberships   to authenticated;

grant select, insert, update, delete on public.rooms         to authenticated;
grant select, insert, update, delete on public.beds          to authenticated;
grant select, insert, update, delete on public.students      to authenticated;
grant select, insert, update, delete on public.allocations   to authenticated;

-- Functions used by RLS policies and the app.
grant execute on function public.has_hostel_role(uuid, public.app_role[]) to authenticated;
grant execute on function public.is_hostel_staff(uuid)                    to authenticated;
grant execute on function public.is_org_member(uuid)                      to authenticated;
grant execute on function public.bed_availability(uuid, date)             to authenticated;
