-- Add many rooms (e.g. a whole floor) in one step: all of them or none.
-- p_rooms: [{ "number": "101", "sharing": 2, "monthly_rent": 6500,
--             "block": null, "floor": 1, "is_ac": false }, ...]
create or replace function public.create_rooms(p_hostel_id uuid, p_rooms jsonb)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_clash text;
  r record;
  v_count int := 0;
begin
  if jsonb_typeof(p_rooms) <> 'array' or jsonb_array_length(p_rooms) = 0 then
    raise exception 'Add at least one room';
  end if;
  if jsonb_array_length(p_rooms) > 100 then
    raise exception 'Add at most 100 rooms at a time';
  end if;

  -- Report every clash at once instead of failing on the first one.
  select string_agg(distinct n.number, ', ') into v_clash
  from (
    select nullif(trim(x ->> 'block'), '') as block, trim(x ->> 'number') as number
    from jsonb_array_elements(p_rooms) as x
  ) n
  where exists (
          select 1 from public.rooms ro
          where ro.hostel_id = p_hostel_id and ro.block is not distinct from n.block and ro.number = n.number
        )
     or (select count(*) from jsonb_array_elements(p_rooms) y
         where nullif(trim(y ->> 'block'), '') is not distinct from n.block
           and trim(y ->> 'number') = n.number) > 1;

  if v_clash is not null then
    raise exception 'These room numbers already exist or are repeated: %', v_clash using errcode = '23505';
  end if;

  for r in
    select * from jsonb_to_recordset(p_rooms)
      as x(number text, sharing int, monthly_rent numeric, block text, floor int, is_ac boolean)
  loop
    perform public.create_room(
      p_hostel_id, r.number, r.sharing, coalesce(r.monthly_rent, 0), r.block, r.floor, coalesce(r.is_ac, false)
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.create_rooms(uuid, jsonb) to authenticated;
revoke execute on function public.create_rooms(uuid, jsonb) from anon, public;
