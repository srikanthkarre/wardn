-- Wardn: rooms, beds, residents and bed allocations (used from phase 1)

create table public.rooms (
  id           uuid primary key default gen_random_uuid(),
  hostel_id    uuid not null references public.hostels (id) on delete cascade,
  block        text,                 -- building / wing, optional
  floor        int,
  number       text not null,
  sharing      int not null default 2 check (sharing between 1 and 12),
  is_ac        boolean not null default false,
  monthly_rent numeric(10,2) not null default 0 check (monthly_rent >= 0),  -- per bed
  notes        text,
  created_at   timestamptz not null default now(),
  unique (hostel_id, block, number)
);
create index on public.rooms (hostel_id);

create table public.beds (
  id          uuid primary key default gen_random_uuid(),
  hostel_id   uuid not null references public.hostels (id) on delete cascade,
  room_id     uuid not null references public.rooms (id) on delete cascade,
  label       text not null,          -- e.g. A, B, C
  status      text not null default 'active' check (status in ('active', 'maintenance', 'blocked')),
  created_at  timestamptz not null default now(),
  unique (room_id, label)
);
create index on public.beds (hostel_id);

create table public.students (
  id                uuid primary key default gen_random_uuid(),
  hostel_id         uuid not null references public.hostels (id) on delete cascade,
  user_id           uuid references auth.users (id) on delete set null,  -- set when the resident gets app access
  full_name         text not null,
  phone             text,
  email             text,
  gender            text check (gender in ('male', 'female', 'other')),
  date_of_birth     date,
  id_proof_type     text,              -- Aadhaar, passport, ...
  id_proof_number   text,
  institution       text,              -- college / company
  course_or_role    text,
  permanent_address text,
  guardian_name     text,
  guardian_phone    text,
  guardian_relation text,
  emergency_contact text,
  photo_path        text,              -- Supabase Storage path
  status            text not null default 'active' check (status in ('applied', 'active', 'left')),
  custom_fields     jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index on public.students (hostel_id);
create index on public.students (user_id);

-- A bed is held by one resident for a date range; end_date null = open-ended.
create table public.allocations (
  id           uuid primary key default gen_random_uuid(),
  hostel_id    uuid not null references public.hostels (id) on delete cascade,
  bed_id       uuid not null references public.beds (id) on delete restrict,
  student_id   uuid not null references public.students (id) on delete cascade,
  start_date   date not null,
  end_date     date,                   -- last night in the bed (inclusive)
  monthly_rent numeric(10,2) not null check (monthly_rent >= 0),
  deposit      numeric(10,2) not null default 0 check (deposit >= 0),
  created_at   timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  -- no double booking of a bed over overlapping dates
  constraint allocations_no_overlap exclude using gist (
    bed_id with =,
    daterange(start_date, end_date, '[]') with &&
  )
);
create index on public.allocations (hostel_id);
create index on public.allocations (student_id);

-- Bed availability for any date: free beds are those with no allocation covering it.
create or replace function public.bed_availability(p_hostel_id uuid, p_on date default current_date)
returns table (
  bed_id uuid, room_id uuid, room_number text, block text, floor int, bed_label text,
  is_free boolean, student_id uuid, student_name text, occupied_until date
)
language sql
stable
security invoker
set search_path = ''
as $$
  select b.id, r.id, r.number, r.block, r.floor, b.label,
         a.id is null and b.status = 'active',
         s.id, s.full_name, a.end_date
  from public.beds b
  join public.rooms r on r.id = b.room_id
  left join public.allocations a
    on a.bed_id = b.id and daterange(a.start_date, a.end_date, '[]') @> p_on
  left join public.students s on s.id = a.student_id
  where b.hostel_id = p_hostel_id and public.is_hostel_staff(p_hostel_id)
  order by r.block nulls first, r.number, b.label;
$$;

-- Keep hostel_id consistent with the parent row
create or replace function public.check_same_hostel()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'beds' then
    if (select hostel_id from public.rooms where id = new.room_id) <> new.hostel_id then
      raise exception 'Bed and room belong to different hostels';
    end if;
  elsif tg_table_name = 'allocations' then
    if (select hostel_id from public.beds where id = new.bed_id) <> new.hostel_id
       or (select hostel_id from public.students where id = new.student_id) <> new.hostel_id then
      raise exception 'Allocation, bed and student must be in the same hostel';
    end if;
  end if;
  return new;
end;
$$;
create trigger beds_same_hostel before insert or update on public.beds
  for each row execute function public.check_same_hostel();
create trigger allocations_same_hostel before insert or update on public.allocations
  for each row execute function public.check_same_hostel();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.rooms       enable row level security;
alter table public.beds        enable row level security;
alter table public.students    enable row level security;
alter table public.allocations enable row level security;

-- rooms and beds: any member reads; owner/manager write
create policy "rooms: members read" on public.rooms for select to authenticated
  using (public.has_hostel_role(hostel_id));
create policy "rooms: managers write" on public.rooms for all to authenticated
  using (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]))
  with check (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]));

create policy "beds: members read" on public.beds for select to authenticated
  using (public.has_hostel_role(hostel_id));
create policy "beds: managers write" on public.beds for all to authenticated
  using (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]))
  with check (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]));

-- students: staff read; a resident reads their own record; owner/manager write
create policy "students: staff or self read" on public.students for select to authenticated
  using (public.is_hostel_staff(hostel_id) or user_id = auth.uid());
create policy "students: managers write" on public.students for all to authenticated
  using (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]))
  with check (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]));

-- allocations: staff read; resident reads own; owner/manager write
create policy "allocations: staff or self read" on public.allocations for select to authenticated
  using (
    public.is_hostel_staff(hostel_id)
    or exists (select 1 from public.students s where s.id = allocations.student_id and s.user_id = auth.uid())
  );
create policy "allocations: managers write" on public.allocations for all to authenticated
  using (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]))
  with check (public.has_hostel_role(hostel_id, array['owner','manager']::public.app_role[]));
