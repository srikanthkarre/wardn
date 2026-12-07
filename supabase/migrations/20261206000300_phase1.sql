-- Phase 1: room setup, resident onboarding / check-out, vacancy calendar.
-- All functions are security invoker, so the caller's RLS policies still apply.

-- A room with no block must still be unique by number (NULLs are distinct by default).
alter table public.rooms drop constraint rooms_hostel_id_block_number_key;
alter table public.rooms add constraint rooms_hostel_id_block_number_key
  unique nulls not distinct (hostel_id, block, number);

-- Create a room together with its beds, labelled A, B, C, ...
create or replace function public.create_room(
  p_hostel_id    uuid,
  p_number       text,
  p_sharing      int,
  p_monthly_rent numeric,
  p_block        text default null,
  p_floor        int default null,
  p_is_ac        boolean default false,
  p_notes        text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_room uuid;
begin
  insert into public.rooms (hostel_id, block, floor, number, sharing, is_ac, monthly_rent, notes)
  values (p_hostel_id, nullif(trim(p_block), ''), p_floor, trim(p_number), p_sharing, p_is_ac, p_monthly_rent,
          nullif(trim(p_notes), ''))
  returning id into v_room;

  insert into public.beds (hostel_id, room_id, label)
  select p_hostel_id, v_room, chr(64 + i)
  from generate_series(1, p_sharing) as i;

  return v_room;
end;
$$;

-- Add a resident and put them in a bed in one step.
-- p_student is a JSON object with the students columns (full_name required).
create or replace function public.onboard_resident(
  p_hostel_id    uuid,
  p_student      jsonb,
  p_bed_id       uuid,
  p_start_date   date,
  p_monthly_rent numeric,
  p_deposit      numeric default 0
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_student uuid;
begin
  insert into public.students (
    hostel_id, full_name, phone, email, gender, date_of_birth, id_proof_type, id_proof_number,
    institution, course_or_role, permanent_address, guardian_name, guardian_phone, guardian_relation,
    emergency_contact, status
  )
  select p_hostel_id, s.full_name, s.phone, s.email, s.gender, s.date_of_birth, s.id_proof_type,
         s.id_proof_number, s.institution, s.course_or_role, s.permanent_address, s.guardian_name,
         s.guardian_phone, s.guardian_relation, s.emergency_contact,
         case when p_start_date > current_date then 'applied' else 'active' end
  from jsonb_populate_record(null::public.students, p_student) as s
  returning id into v_student;

  insert into public.allocations (hostel_id, bed_id, student_id, start_date, monthly_rent, deposit)
  values (p_hostel_id, p_bed_id, v_student, p_start_date, p_monthly_rent, coalesce(p_deposit, 0));

  return v_student;
exception
  when exclusion_violation then
    raise exception 'That bed is already taken on or after %. Pick another bed or date.', p_start_date
      using errcode = '23P01';
end;
$$;

-- Check a resident out: their last night is p_end_date (inclusive).
create or replace function public.checkout_resident(p_student_id uuid, p_end_date date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_open uuid;
begin
  select id into v_open from public.allocations
  where student_id = p_student_id and (end_date is null or end_date >= current_date)
  order by start_date desc
  limit 1;

  if v_open is null then
    raise exception 'No current bed to check out of';
  end if;

  update public.allocations set end_date = greatest(p_end_date, start_date) where id = v_open;
  -- The app derives "living here / moved out" from allocation dates; keep the column roughly in step.
  if p_end_date < current_date then
    update public.students set status = 'left', updated_at = now() where id = p_student_id;
  end if;
end;
$$;

-- Free and total bed counts for every day in a range (for the vacancy calendar).
create or replace function public.vacancy_by_day(p_hostel_id uuid, p_from date, p_to date)
returns table (day date, total_beds int, free_beds int)
language sql
stable
security invoker
set search_path = ''
as $$
  select d::date,
         count(b.id)::int,
         count(b.id) filter (where b.status = 'active' and not exists (
           select 1 from public.allocations a
           where a.bed_id = b.id and daterange(a.start_date, a.end_date, '[]') @> d::date
         ))::int
  from generate_series(p_from::timestamp, least(p_to, p_from + 92)::timestamp, interval '1 day') as d
  left join public.beds b on b.hostel_id = p_hostel_id
  where public.is_hostel_staff(p_hostel_id)
  group by d
  order by d;
$$;

grant execute on function public.create_room(uuid, text, int, numeric, text, int, boolean, text) to authenticated;
grant execute on function public.onboard_resident(uuid, jsonb, uuid, date, numeric, numeric)      to authenticated;
grant execute on function public.checkout_resident(uuid, date)                                     to authenticated;
grant execute on function public.vacancy_by_day(uuid, date, date)                                  to authenticated;
revoke execute on function public.create_room(uuid, text, int, numeric, text, int, boolean, text) from anon, public;
revoke execute on function public.onboard_resident(uuid, jsonb, uuid, date, numeric, numeric)      from anon, public;
revoke execute on function public.checkout_resident(uuid, date)                                     from anon, public;
revoke execute on function public.vacancy_by_day(uuid, date, date)                                  from anon, public;
