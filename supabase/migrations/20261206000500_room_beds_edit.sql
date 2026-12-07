-- Editing rooms and beds after setup.
-- rooms.sharing always equals the room's number of non-retired beds; only these functions change it.
-- A bed with stay history is never deleted: it is 'retired' (hidden everywhere, kept for history).

alter table public.beds drop constraint beds_status_check;
alter table public.beds add constraint beds_status_check
  check (status in ('active', 'maintenance', 'blocked', 'retired'));

-- Does the bed have a resident today or booked for later?
create or replace function public.bed_has_current_or_future_stay(p_bed_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.allocations a
    where a.bed_id = p_bed_id and (a.end_date is null or a.end_date >= current_date)
  );
$$;

create or replace function public.sync_room_sharing(p_room_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.rooms
  set sharing = (select count(*) from public.beds b where b.room_id = p_room_id and b.status <> 'retired')
  where id = p_room_id;
$$;

-- Add beds to a room, labelled with the first unused letters (A..Z, then A2, B2, ...).
create or replace function public.add_beds(p_room_id uuid, p_count int default 1)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_hostel uuid;
  v_current int;
begin
  select hostel_id into v_hostel from public.rooms where id = p_room_id;
  if v_hostel is null then
    raise exception 'Room not found';
  end if;

  select count(*) into v_current from public.beds where room_id = p_room_id and status <> 'retired';
  if p_count < 1 or v_current + p_count > 12 then
    raise exception 'A room can have at most 12 beds (it has %).', v_current;
  end if;

  insert into public.beds (hostel_id, room_id, label)
  select v_hostel, p_room_id, l.label
  from (
    select i, case when i <= 26 then chr(64 + i) else chr(64 + (i - 1) % 26 + 1) || ((i - 1) / 26 + 1) end as label
    from generate_series(1, 200) as i
  ) l
  where not exists (select 1 from public.beds b where b.room_id = p_room_id and b.label = l.label)
  order by l.i
  limit p_count;

  perform public.sync_room_sharing(p_room_id);
  return p_count;
end;
$$;

-- Remove a bed. Returns 'deleted', or 'retired' when it has past stays to keep.
create or replace function public.remove_bed(p_bed_id uuid)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_room uuid;
  v_left int;
begin
  select room_id into v_room from public.beds where id = p_bed_id and status <> 'retired';
  if v_room is null then
    raise exception 'Bed not found';
  end if;

  if public.bed_has_current_or_future_stay(p_bed_id) then
    raise exception 'Someone is in this bed or booked into it. Check them out first.';
  end if;

  select count(*) into v_left from public.beds where room_id = v_room and status <> 'retired';
  if v_left <= 1 then
    raise exception 'A room needs at least one bed. Delete the room instead.';
  end if;

  if exists (select 1 from public.allocations where bed_id = p_bed_id) then
    update public.beds set status = 'retired' where id = p_bed_id;
    perform public.sync_room_sharing(v_room);
    return 'retired';
  end if;

  delete from public.beds where id = p_bed_id;
  perform public.sync_room_sharing(v_room);
  return 'deleted';
end;
$$;

-- Mark a bed active / under maintenance / blocked.
create or replace function public.set_bed_status(p_bed_id uuid, p_status text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_status not in ('active', 'maintenance', 'blocked') then
    raise exception 'Unknown bed status %', p_status;
  end if;
  if p_status <> 'active' and exists (
    select 1 from public.allocations a
    where a.bed_id = p_bed_id and daterange(a.start_date, a.end_date, '[]') @> current_date
  ) then
    raise exception 'Someone is living in this bed. Check them out before taking it out of use.';
  end if;

  update public.beds set status = p_status where id = p_bed_id and status <> 'retired';
  if not found then
    raise exception 'Bed not found';
  end if;
end;
$$;

-- Delete a room that has never been used. Rooms with stay history keep it; remove beds instead.
create or replace function public.delete_room(p_room_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.allocations a join public.beds b on b.id = a.bed_id where b.room_id = p_room_id
  ) then
    raise exception 'This room has stay history, so it can''t be deleted. Remove its unused beds instead.';
  end if;
  delete from public.rooms where id = p_room_id;
  if not found then
    raise exception 'Room not found';
  end if;
end;
$$;

-- New stays only go into beds that are in use.
create or replace function public.check_bed_usable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select status from public.beds where id = new.bed_id) <> 'active' then
    raise exception 'This bed is not available (under maintenance, blocked or removed).';
  end if;
  return new;
end;
$$;
create trigger allocations_bed_usable before insert on public.allocations
  for each row execute function public.check_bed_usable();

-- Retired beds disappear from availability and the vacancy calendar.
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
  where b.hostel_id = p_hostel_id and b.status <> 'retired' and public.is_hostel_staff(p_hostel_id)
  order by r.block nulls first, r.number, b.label;
$$;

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
  left join public.beds b on b.hostel_id = p_hostel_id and b.status <> 'retired'
  where public.is_hostel_staff(p_hostel_id)
  group by d
  order by d;
$$;

grant execute on function public.bed_has_current_or_future_stay(uuid) to authenticated;
grant execute on function public.sync_room_sharing(uuid)               to authenticated;
grant execute on function public.add_beds(uuid, int)                   to authenticated;
grant execute on function public.remove_bed(uuid)                      to authenticated;
grant execute on function public.set_bed_status(uuid, text)            to authenticated;
grant execute on function public.delete_room(uuid)                     to authenticated;
revoke execute on function public.bed_has_current_or_future_stay(uuid) from anon, public;
revoke execute on function public.sync_room_sharing(uuid)               from anon, public;
revoke execute on function public.add_beds(uuid, int)                   from anon, public;
revoke execute on function public.remove_bed(uuid)                      from anon, public;
revoke execute on function public.set_bed_status(uuid, text)            from anon, public;
revoke execute on function public.delete_room(uuid)                     from anon, public;
