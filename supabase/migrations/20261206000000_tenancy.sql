-- Wardn: multi-tenant foundation
-- organizations -> hostels -> memberships (role per hostel)
-- Every business table carries hostel_id and is protected by Row Level Security.

create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum (
  'owner',        -- full control of the hostel, Drive connection, staff
  'manager',      -- warden: residents, rooms, payments, expenses
  'accountant',   -- money modules and reports
  'mess_staff',   -- menus and meal attendance
  'resident',     -- a student living in the hostel
  'guardian'      -- read-only view of a resident
);

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  phone       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (new.id, new.raw_user_meta_data ->> 'full_name', new.phone)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  created_by  uuid not null default auth.uid() references auth.users (id),
  created_at  timestamptz not null default now()
);

create table public.hostels (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  name             text not null check (length(trim(name)) > 0),
  address          text,
  city             text,
  phone            text,
  hostel_type      text not null default 'co-ed' check (hostel_type in ('boys', 'girls', 'co-ed')),
  currency         text not null default 'INR',
  timezone         text not null default 'Asia/Kolkata',
  drive_folder_id  text,          -- Google Drive folder for exports (phase 3)
  created_at       timestamptz not null default now()
);
create index on public.hostels (org_id);

create table public.memberships (
  id          uuid primary key default gen_random_uuid(),
  hostel_id   uuid not null references public.hostels (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        public.app_role not null,
  created_at  timestamptz not null default now(),
  unique (hostel_id, user_id)
);
create index on public.memberships (user_id);

-- ---------------------------------------------------------------------------
-- Access helpers (security definer so RLS policies don't recurse)
-- ---------------------------------------------------------------------------
create or replace function public.has_hostel_role(p_hostel_id uuid, p_roles public.app_role[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.hostel_id = p_hostel_id
      and m.user_id = auth.uid()
      and (p_roles is null or m.role = any (p_roles))
  );
$$;

-- Staff = everyone who runs the hostel (not residents or guardians)
create or replace function public.is_hostel_staff(p_hostel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_hostel_role(p_hostel_id, array['owner','manager','accountant','mess_staff']::public.app_role[]);
$$;

create or replace function public.is_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    join public.hostels h on h.id = m.hostel_id
    where h.org_id = p_org_id and m.user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- Onboarding: create an organization + hostel and make the caller its owner.
-- Pass p_org_id to add another hostel to an organization you already own.
-- ---------------------------------------------------------------------------
create or replace function public.create_hostel(
  p_hostel_name text,
  p_org_name    text default null,
  p_org_id      uuid default null,
  p_city        text default null,
  p_address     text default null,
  p_phone       text default null,
  p_hostel_type text default 'co-ed'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid := p_org_id;
  v_hostel uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  if v_org is null then
    insert into public.organizations (name, created_by)
    values (coalesce(nullif(trim(p_org_name), ''), p_hostel_name), v_uid)
    returning id into v_org;
  elsif not exists (
    select 1 from public.memberships m
    join public.hostels h on h.id = m.hostel_id
    where h.org_id = v_org and m.user_id = v_uid and m.role = 'owner'
  ) then
    raise exception 'Only an owner can add hostels to this organization' using errcode = '42501';
  end if;

  insert into public.hostels (org_id, name, city, address, phone, hostel_type)
  values (v_org, p_hostel_name, p_city, p_address, p_phone, coalesce(p_hostel_type, 'co-ed'))
  returning id into v_hostel;

  insert into public.memberships (hostel_id, user_id, role)
  values (v_hostel, v_uid, 'owner');

  return v_hostel;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.organizations enable row level security;
alter table public.hostels       enable row level security;
alter table public.memberships   enable row level security;

-- profiles: yourself, plus staff can see people in their hostels
create policy "profiles: read own or same hostel staff" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1 from public.memberships m
      where m.user_id = profiles.id and public.is_hostel_staff(m.hostel_id)
    )
  );
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- organizations: members can read; owners can rename
create policy "orgs: members read" on public.organizations
  for select to authenticated
  using (public.is_org_member(id) or created_by = auth.uid());
create policy "orgs: owners update" on public.organizations
  for update to authenticated
  using (exists (
    select 1 from public.hostels h
    where h.org_id = organizations.id and public.has_hostel_role(h.id, array['owner']::public.app_role[])
  ));

-- hostels: members read; owners/managers update; creation only via create_hostel()
create policy "hostels: members read" on public.hostels
  for select to authenticated
  using (public.has_hostel_role(id));
create policy "hostels: owner or manager update" on public.hostels
  for update to authenticated
  using (public.has_hostel_role(id, array['owner','manager']::public.app_role[]))
  with check (public.has_hostel_role(id, array['owner','manager']::public.app_role[]));
create policy "hostels: owner delete" on public.hostels
  for delete to authenticated
  using (public.has_hostel_role(id, array['owner']::public.app_role[]));

-- memberships: see your own; staff see the hostel's; owners manage
create policy "memberships: read" on public.memberships
  for select to authenticated
  using (user_id = auth.uid() or public.is_hostel_staff(hostel_id));
create policy "memberships: owners insert" on public.memberships
  for insert to authenticated
  with check (public.has_hostel_role(hostel_id, array['owner']::public.app_role[]));
create policy "memberships: owners update" on public.memberships
  for update to authenticated
  using (public.has_hostel_role(hostel_id, array['owner']::public.app_role[]))
  with check (public.has_hostel_role(hostel_id, array['owner']::public.app_role[]));
create policy "memberships: owners delete" on public.memberships
  for delete to authenticated
  using (public.has_hostel_role(hostel_id, array['owner']::public.app_role[]) and user_id <> auth.uid());

grant execute on function public.create_hostel(text, text, uuid, text, text, text, text) to authenticated;
revoke execute on function public.create_hostel(text, text, uuid, text, text, text, text) from anon, public;
