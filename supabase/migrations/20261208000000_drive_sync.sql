-- Phase 3: Google Drive and Sheets sync.
-- An organization links one Google account. Its Drive gets:
--   Wardn/<hostel>/Residents/<name – room/bed – id>/   (ID-proof photos, stored only in Drive)
--   Wardn/<hostel>/Sheets/<hostel> – Wardn             (Google Sheet: Residents + Monthly stats tabs)
-- The Google refresh token never reaches the app: only the Edge Functions (service role) read it.
-- Changes mark a hostel dirty; pg_cron calls the drive-sync function, which rewrites the sheet.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
-- What the app may see about the linked account.
create table public.drive_connections (
  org_id          uuid primary key references public.organizations (id) on delete cascade,
  google_email    text,
  root_folder_id  text,                 -- the "Wardn" folder
  status          text not null default 'connected' check (status in ('connected', 'error', 'disconnected')),
  last_error      text,
  connected_by    uuid references auth.users (id) on delete set null,
  connected_at    timestamptz not null default now()
);

-- Secrets: no grants to app roles, no policies. Service role only.
create table public.drive_tokens (
  org_id            uuid primary key references public.organizations (id) on delete cascade,
  refresh_token     text not null,
  access_token      text,
  access_expires_at timestamptz
);

-- Per-hostel Drive ids and sync state.
create table public.drive_hostels (
  hostel_id            uuid primary key references public.hostels (id) on delete cascade,
  folder_id            text,
  residents_folder_id  text,
  sheets_folder_id     text,
  sheet_id             text,
  dirty_since          timestamptz default now(),   -- null = nothing waiting to sync
  sync_started_at      timestamptz,                  -- set while a sync runs (lock)
  last_synced_at       timestamptz,
  last_attempt_at      timestamptz,                  -- end of the latest run, ok or not
  last_error           text
);

-- One Drive folder per resident.
create table public.drive_students (
  student_id   uuid primary key references public.students (id) on delete cascade,
  hostel_id    uuid not null references public.hostels (id) on delete cascade,
  folder_id    text not null,
  folder_name  text not null
);
create index on public.drive_students (hostel_id);

-- ID-proof photos. The image itself lives only in Drive.
create table public.id_proof_files (
  id             uuid primary key default gen_random_uuid(),
  hostel_id      uuid not null references public.hostels (id) on delete cascade,
  student_id     uuid not null references public.students (id) on delete cascade,
  drive_file_id  text not null,
  file_name      text not null,
  mime_type      text not null,
  uploaded_by    uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index on public.id_proof_files (student_id);

-- ---------------------------------------------------------------------------
-- Access: org members see the connection; hostel staff see sync state and photos.
-- All writes go through the Edge Functions (service role), so there are no write grants.
-- ---------------------------------------------------------------------------
alter table public.drive_connections enable row level security;
alter table public.drive_tokens      enable row level security;
alter table public.drive_hostels     enable row level security;
alter table public.drive_students    enable row level security;
alter table public.id_proof_files    enable row level security;

create policy "drive_connections: org members read" on public.drive_connections
  for select to authenticated using (public.is_org_member(org_id));
create policy "drive_hostels: staff read" on public.drive_hostels
  for select to authenticated using (public.is_hostel_staff(hostel_id));
create policy "drive_students: staff read" on public.drive_students
  for select to authenticated using (public.is_hostel_staff(hostel_id));
create policy "id_proof_files: staff read" on public.id_proof_files
  for select to authenticated using (public.is_hostel_staff(hostel_id));

grant select on public.drive_connections to authenticated;
grant select on public.drive_hostels     to authenticated;
grant select on public.drive_students    to authenticated;
grant select on public.id_proof_files    to authenticated;
-- The Edge Functions also read these existing tables with the service role.
grant select on public.organizations, public.hostels, public.memberships, public.students to service_role;
grant all on public.drive_connections, public.drive_tokens, public.drive_hostels,
             public.drive_students, public.id_proof_files to service_role;

-- ---------------------------------------------------------------------------
-- Mark a hostel dirty when anything shown in Drive changes.
-- Rent charges are skipped: ensure_rent() rewrites them on every read. Rent changes come
-- from allocation changes (tracked) or a new month (covered by the daily resync).
-- ---------------------------------------------------------------------------
create or replace function public.drive_mark_dirty()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_hostel uuid := (case when tg_table_name = 'hostels' then v_row ->> 'id' else v_row ->> 'hostel_id' end)::uuid;
begin
  if tg_table_name = 'charges' and v_row ->> 'kind' = 'rent' then
    return null;
  end if;
  update public.drive_hostels
     set dirty_since = now()
   where hostel_id = v_hostel and dirty_since is null;
  return null;
end;
$$;

create trigger drive_dirty after insert or update or delete on public.students
  for each row execute function public.drive_mark_dirty();
create trigger drive_dirty after insert or update or delete on public.allocations
  for each row execute function public.drive_mark_dirty();
create trigger drive_dirty after insert or update or delete on public.payments
  for each row execute function public.drive_mark_dirty();
create trigger drive_dirty after insert or update or delete on public.charges
  for each row execute function public.drive_mark_dirty();
create trigger drive_dirty after insert or update or delete on public.beds
  for each row execute function public.drive_mark_dirty();
create trigger drive_dirty after insert or update or delete on public.rooms
  for each row execute function public.drive_mark_dirty();
create trigger drive_dirty after update of name on public.hostels
  for each row execute function public.drive_mark_dirty();

-- A hostel added to a connected organization starts syncing too.
create or replace function public.drive_add_hostel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.drive_hostels (hostel_id)
  select new.id
  where exists (select 1 from public.drive_connections c where c.org_id = new.org_id and c.status <> 'disconnected')
  on conflict do nothing;
  return null;
end;
$$;
create trigger drive_add_hostel after insert on public.hostels
  for each row execute function public.drive_add_hostel();

-- ---------------------------------------------------------------------------
-- Sync worker helpers (service role only)
-- ---------------------------------------------------------------------------
-- Is this hostel waiting to sync? Dirty for 20+ seconds (lets a burst of edits settle),
-- never synced, or not synced yet today. After a failed run, wait 10 minutes before retrying.
create or replace function public.drive_hostel_due(d public.drive_hostels)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (d.dirty_since <= now() - interval '20 seconds'
          or d.last_synced_at is null
          or d.last_synced_at < date_trunc('day', now()))
     and (d.last_error is null or d.last_attempt_at is null or d.last_attempt_at < now() - interval '10 minutes');
$$;

-- Lock hostels for a sync run and return them. p_hostel_id: sync this one now ("Sync now").
create or replace function public.drive_claim_hostels(p_hostel_id uuid default null, p_limit int default 5)
returns table (hostel_id uuid, started_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  update public.drive_hostels d
     set sync_started_at = now()
   where d.hostel_id in (
           select d2.hostel_id
           from public.drive_hostels d2
           join public.hostels h on h.id = d2.hostel_id
           join public.drive_connections c on c.org_id = h.org_id and c.status = 'connected'
           where (d2.sync_started_at is null or d2.sync_started_at < now() - interval '5 minutes')
             and (case when p_hostel_id is null then public.drive_hostel_due(d2) else d2.hostel_id = p_hostel_id end)
           order by d2.dirty_since nulls last
           limit p_limit
           for update of d2 skip locked)
  returning d.hostel_id, d.sync_started_at;
$$;

-- Release the lock. Changes made after the run started stay dirty for the next run.
create or replace function public.drive_finish_sync(p_hostel_id uuid, p_started timestamptz, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.drive_hostels
     set sync_started_at = null,
         last_attempt_at = now(),
         last_error = p_error,
         last_synced_at = case when p_error is null then now() else last_synced_at end,
         dirty_since = case when p_error is null and dirty_since <= p_started then null else dirty_since end
   where hostel_id = p_hostel_id;
$$;

-- Everything the sheet and folders need for one hostel, as JSON.
-- Bills rent up to today first, as ensure_rent() does for the app.
create or replace function public.drive_sheet_data(p_hostel_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.hostel_today(p_hostel_id);
  v_id uuid;
  v_result jsonb;
begin
  for v_id in
    select id from public.allocations
    where hostel_id = p_hostel_id and start_date <= v_today
      and (end_date is null or end_date >= (date_trunc('month', v_today) - interval '1 month')::date)
  loop
    perform public.sync_allocation_rent(v_id, v_today);
  end loop;

  with
  stay as (   -- the stay to show: current, else next upcoming, else the latest
    select distinct on (a.student_id)
           a.student_id, a.start_date, a.end_date, a.monthly_rent, a.deposit,
           r.block, r.number as room_number, b.label as bed_label
    from public.allocations a
    join public.beds b on b.id = a.bed_id
    join public.rooms r on r.id = b.room_id
    where a.hostel_id = p_hostel_id
    order by a.student_id,
             (a.start_date <= v_today and (a.end_date is null or a.end_date >= v_today)) desc,
             (a.start_date > v_today) desc,
             a.start_date desc
  ),
  state as (
    select a.student_id,
           case when bool_or(a.start_date <= v_today and (a.end_date is null or a.end_date >= v_today)) then 'Living'
                when bool_or(a.start_date > v_today) then 'Upcoming'
                else 'Left' end as label
    from public.allocations a
    where a.hostel_id = p_hostel_id
    group by a.student_id
  ),
  ch as (
    select c.student_id, c.due_date, c.amount,
           sum(c.amount) over (partition by c.student_id order by c.due_date, c.created_at, c.id) as running
    from public.charges c
    where c.hostel_id = p_hostel_id
  ),
  pay as (
    select p.student_id,
           coalesce(sum(p.amount) filter (where p.purpose = 'dues'), 0) as paid,
           coalesce(sum(case
             when p.purpose = 'advance' then p.amount
             when p.purpose = 'advance_refund' then -p.amount
             when p.method = 'advance' then -p.amount
             else 0 end), 0) as advance
    from public.payments p
    where p.hostel_id = p_hostel_id and p.voided_at is null
    group by p.student_id
  ),
  residents as (
    select jsonb_agg(jsonb_build_object(
             'id', s.id,
             'full_name', s.full_name,
             'state', coalesce(st.label, 'No bed'),
             'room', case when y.room_number is null then null
                          else coalesce(y.block || '-', '') || y.room_number end,
             'bed', y.bed_label,
             'start_date', y.start_date,
             'end_date', y.end_date,
             'monthly_rent', y.monthly_rent,
             'deposit', y.deposit,
             'balance', coalesce((select sum(ch.amount) from ch where ch.student_id = s.id), 0) - coalesce(pay.paid, 0),
             'advance', coalesce(pay.advance, 0),
             'unpaid_since', (select min(ch.due_date) from ch
                              where ch.student_id = s.id and ch.running > coalesce(pay.paid, 0)),
             'phone', s.phone, 'email', s.email, 'gender', s.gender, 'date_of_birth', s.date_of_birth,
             'id_proof_type', s.id_proof_type, 'id_proof_number', s.id_proof_number,
             'institution', s.institution, 'course_or_role', s.course_or_role,
             'permanent_address', s.permanent_address,
             'guardian_name', s.guardian_name, 'guardian_relation', s.guardian_relation,
             'guardian_phone', s.guardian_phone, 'emergency_contact', s.emergency_contact,
             'id_photos', (select count(*) from public.id_proof_files f where f.student_id = s.id),
             'folder_id', ds.folder_id, 'folder_name', ds.folder_name
           ) order by s.full_name) as list
    from public.students s
    left join stay y on y.student_id = s.id
    left join state st on st.student_id = s.id
    left join pay on pay.student_id = s.id
    left join public.drive_students ds on ds.student_id = s.id
    where s.hostel_id = p_hostel_id
  ),
  bounds as (
    select date_trunc('month', least(
             (select min(start_date) from public.allocations where hostel_id = p_hostel_id),
             (select min(paid_on) from public.payments where hostel_id = p_hostel_id),
             (select min(due_date) from public.charges where hostel_id = p_hostel_id),
             v_today))::date as first_month
  ),
  months as (
    select m::date as start,
           (m + interval '1 month - 1 day')::date as finish,
           least((m + interval '1 month - 1 day')::date, v_today) as upto
    from bounds, generate_series(bounds.first_month, date_trunc('month', v_today), interval '1 month') m
  ),
  beds_now as (
    select count(*) as n from public.beds where hostel_id = p_hostel_id and status <> 'retired'
  ),
  stats as (
    select jsonb_agg(jsonb_build_object(
             'month', to_char(m.start, 'YYYY-MM'),
             'rent_billed', (select coalesce(sum(c.amount), 0) from public.charges c
                             where c.hostel_id = p_hostel_id and c.kind = 'rent' and c.due_date between m.start and m.finish),
             'damages_billed', (select coalesce(sum(c.amount), 0) from public.charges c
                                where c.hostel_id = p_hostel_id and c.kind = 'damage' and c.due_date between m.start and m.finish),
             'collected', (select coalesce(sum(p.amount), 0) from public.payments p
                           where p.hostel_id = p_hostel_id and p.voided_at is null and p.method <> 'advance'
                             and p.purpose in ('dues', 'advance') and p.paid_on between m.start and m.finish),
             'refunded', (select coalesce(sum(p.amount), 0) from public.payments p
                          where p.hostel_id = p_hostel_id and p.voided_at is null and p.purpose = 'advance_refund'
                            and p.paid_on between m.start and m.finish),
             'outstanding', (select coalesce(sum(greatest(x.owed, 0)), 0) from (
                               select s.id,
                                      (select coalesce(sum(c.amount), 0) from public.charges c
                                        where c.student_id = s.id and c.due_date <= m.upto)
                                    - (select coalesce(sum(p.amount), 0) from public.payments p
                                        where p.student_id = s.id and p.voided_at is null and p.purpose = 'dues'
                                          and p.paid_on <= m.upto) as owed
                               from public.students s where s.hostel_id = p_hostel_id) x),
             'beds', beds_now.n,
             'occupancy_pct', case when beds_now.n = 0 then 0 else round(100.0 *
                 (select coalesce(sum(greatest(0, least(coalesce(a.end_date, m.upto), m.upto) - greatest(a.start_date, m.start) + 1)), 0)
                  from public.allocations a where a.hostel_id = p_hostel_id)
                 / (beds_now.n * (m.upto - m.start + 1)), 1) end,
             'occupied_at_end', (select count(*) from public.allocations a
                                 where a.hostel_id = p_hostel_id and a.start_date <= m.upto
                                   and (a.end_date is null or a.end_date >= m.upto)),
             'move_ins', (select count(*) from public.allocations a
                          where a.hostel_id = p_hostel_id and a.start_date between m.start and m.finish),
             'move_outs', (select count(*) from public.allocations a
                           where a.hostel_id = p_hostel_id and a.end_date between m.start and m.finish)
           ) order by m.start desc) as list
    from months m, beds_now
  )
  select jsonb_build_object(
           'today', v_today,
           'residents', coalesce((select list from residents), '[]'::jsonb),
           'months', coalesce((select list from stats), '[]'::jsonb))
    into v_result;
  return v_result;
end;
$$;

-- "B-101/A" for the resident's current stay, else the next upcoming one, else the latest.
create or replace function public.drive_student_place(p_student_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(r.block || '-', '') || r.number || '/' || b.label
  from public.allocations a
  join public.beds b on b.id = a.bed_id
  join public.rooms r on r.id = b.room_id
  where a.student_id = p_student_id
  order by (a.start_date <= public.hostel_today(a.hostel_id)
            and (a.end_date is null or a.end_date >= public.hostel_today(a.hostel_id))) desc,
           (a.start_date > public.hostel_today(a.hostel_id)) desc,
           a.start_date desc
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Scheduling. The cron job only calls the function when a hostel is due.
-- The shared secret is generated here and kept in Vault; the function checks it with
-- drive_cron_secret_ok(), so nobody has to copy it around.
-- ---------------------------------------------------------------------------
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'wardn_drive_cron_secret',
                           'Header the pg_cron job sends to the drive-sync Edge Function')
where not exists (select 1 from vault.secrets where name = 'wardn_drive_cron_secret');

create or replace function public.drive_cron_secret_ok(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from vault.decrypted_secrets
                 where name = 'wardn_drive_cron_secret' and decrypted_secret = p_secret);
$$;

-- Called by the google-auth function after a connect (it knows the project URL).
create or replace function public.drive_ensure_cron(p_project_url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform cron.schedule('wardn-drive-sync', '* * * * *', format($job$
    select net.http_post(
      url := %L,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wardn_drive_cron_secret')),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000)
    where exists (
      select 1 from public.drive_hostels d
      join public.hostels h on h.id = d.hostel_id
      join public.drive_connections c on c.org_id = h.org_id and c.status = 'connected'
      where public.drive_hostel_due(d)
        and (d.sync_started_at is null or d.sync_started_at < now() - interval '5 minutes'))
  $job$, rtrim(p_project_url, '/') || '/functions/v1/drive-sync'));
end;
$$;

revoke execute on function public.drive_mark_dirty()                          from anon, authenticated, public;
revoke execute on function public.drive_add_hostel()                          from anon, authenticated, public;
revoke execute on function public.drive_hostel_due(public.drive_hostels)      from anon, authenticated, public;
revoke execute on function public.drive_claim_hostels(uuid, int)              from anon, authenticated, public;
revoke execute on function public.drive_finish_sync(uuid, timestamptz, text)  from anon, authenticated, public;
revoke execute on function public.drive_sheet_data(uuid)                      from anon, authenticated, public;
revoke execute on function public.drive_cron_secret_ok(text)                  from anon, authenticated, public;
revoke execute on function public.drive_student_place(uuid)                   from anon, authenticated, public;
revoke execute on function public.drive_ensure_cron(text)                     from anon, authenticated, public;
grant execute on function public.drive_hostel_due(public.drive_hostels)      to service_role;
grant execute on function public.drive_claim_hostels(uuid, int)              to service_role;
grant execute on function public.drive_finish_sync(uuid, timestamptz, text)  to service_role;
grant execute on function public.drive_sheet_data(uuid)                      to service_role;
grant execute on function public.drive_cron_secret_ok(text)                  to service_role;
grant execute on function public.drive_student_place(uuid)                   to service_role;
grant execute on function public.drive_ensure_cron(text)                     to service_role;
