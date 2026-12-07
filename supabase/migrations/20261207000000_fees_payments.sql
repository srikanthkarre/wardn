-- Phase 2: rent dues, damage charges and payments.
-- Rent is due on the 1st of every month; first and last months are charged by the day.
-- Only rent and damages are charged. An advance is optional and can be used against dues or refunded.
-- A student's balance = sum(charges) - sum(non-voided 'dues' payments); payments are not tied to
-- specific charges, so rent can be recalculated (e.g. on check-out) without touching payments.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.charges (
  id            uuid primary key default gen_random_uuid(),
  hostel_id     uuid not null references public.hostels (id) on delete cascade,
  student_id    uuid not null references public.students (id) on delete cascade,
  allocation_id uuid references public.allocations (id) on delete cascade,  -- set for rent
  kind          text not null check (kind in ('rent', 'damage')),
  description   text,
  period_start  date,                 -- rent: first day covered
  period_end    date,                 -- rent: last day covered
  amount        numeric(10,2) not null check (amount >= 0),
  due_date      date not null,
  created_by    uuid default auth.uid() references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  check (kind <> 'rent' or (allocation_id is not null and period_start is not null and period_end is not null)),
  check (kind <> 'damage' or nullif(trim(description), '') is not null),
  unique (allocation_id, period_start)
);
create index on public.charges (hostel_id);
create index on public.charges (student_id);

create table public.payments (
  id           uuid primary key default gen_random_uuid(),
  hostel_id    uuid not null references public.hostels (id) on delete cascade,
  student_id   uuid not null references public.students (id) on delete cascade,
  receipt_no   int not null,
  purpose      text not null check (purpose in ('dues', 'advance', 'advance_refund')),
  -- 'advance' = paid out of the advance the student already gave (dues only)
  method       text not null check (method in ('cash', 'upi', 'bank', 'card', 'advance')),
  amount       numeric(10,2) not null check (amount > 0),
  paid_on      date not null,
  note         text,
  collected_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  voided_at    timestamptz,
  voided_by    uuid references auth.users (id) on delete set null,
  void_reason  text,
  check (method <> 'advance' or purpose = 'dues'),
  unique (hostel_id, receipt_no)
);
create index on public.payments (hostel_id, paid_on);
create index on public.payments (student_id);

-- Per-hostel receipt counter; only record_payment() touches it.
create table public.hostel_counters (
  hostel_id    uuid primary key references public.hostels (id) on delete cascade,
  last_receipt int not null default 0
);

-- ---------------------------------------------------------------------------
-- Access: owners, managers and accountants handle money; a resident can see their own.
-- ---------------------------------------------------------------------------
create or replace function public.is_finance_staff(p_hostel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_hostel_role(p_hostel_id, array['owner','manager','accountant']::public.app_role[]);
$$;

alter table public.charges         enable row level security;
alter table public.payments        enable row level security;
alter table public.hostel_counters enable row level security;

create policy "charges: finance or own read" on public.charges for select to authenticated
  using (
    public.is_finance_staff(hostel_id)
    or exists (select 1 from public.students s where s.id = charges.student_id and s.user_id = auth.uid())
  );
create policy "charges: finance write" on public.charges for all to authenticated
  using (public.is_finance_staff(hostel_id))
  with check (public.is_finance_staff(hostel_id));

create policy "payments: finance or own read" on public.payments for select to authenticated
  using (
    public.is_finance_staff(hostel_id)
    or exists (select 1 from public.students s where s.id = payments.student_id and s.user_id = auth.uid())
  );
-- No insert/update policies: payments are written only by record_payment() and void_payment().

grant select, insert, update, delete on public.charges  to authenticated;
grant select                         on public.payments to authenticated;

-- ---------------------------------------------------------------------------
-- Rent
-- ---------------------------------------------------------------------------
-- "Today" in the hostel's own timezone (the database runs in UTC).
create or replace function public.hostel_today(p_hostel_id uuid)
returns date
language sql
stable
security invoker
set search_path = ''
as $$
  select (now() at time zone coalesce((select timezone from public.hostels where id = p_hostel_id), 'Asia/Kolkata'))::date;
$$;

-- Rebuild one stay's rent charges for every month from move-in up to p_through's month.
-- Full months cost monthly_rent; partial months cost monthly_rent * days / days in month (rounded to a rupee).
create or replace function public.sync_allocation_rent(p_allocation_id uuid, p_through date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  a public.allocations;
  m date;
  ps date;
  pe date;
  month_end date;
  days_in_month int;
  amt numeric;
  starts date[] := '{}';
begin
  select * into a from public.allocations where id = p_allocation_id;
  if not found then
    return;
  end if;

  for m in
    select generate_series(
      date_trunc('month', a.start_date),
      date_trunc('month', least(coalesce(a.end_date, p_through), p_through)),
      interval '1 month'
    )::date
  loop
    month_end := (m + interval '1 month - 1 day')::date;
    ps := greatest(m, a.start_date);
    pe := least(month_end, coalesce(a.end_date, month_end));
    days_in_month := extract(day from month_end)::int;
    amt := case
      when ps = m and pe = month_end then a.monthly_rent
      else round(a.monthly_rent * (pe - ps + 1) / days_in_month)
    end;

    insert into public.charges (hostel_id, student_id, allocation_id, kind, period_start, period_end, amount, due_date)
    values (a.hostel_id, a.student_id, a.id, 'rent', ps, pe, amt, ps)
    on conflict (allocation_id, period_start)
      do update set period_end = excluded.period_end, amount = excluded.amount, due_date = excluded.due_date;

    starts := starts || ps;
  end loop;

  -- Drop rent for months no longer in the stay (e.g. after an earlier check-out).
  delete from public.charges
  where allocation_id = a.id and kind = 'rent' and period_start <> all (starts);
end;
$$;

-- Make sure every current stay in the hostel is billed through this month. Safe to call any time.
create or replace function public.ensure_rent(p_hostel_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := public.hostel_today(p_hostel_id);
  v_id uuid;
begin
  if not public.is_finance_staff(p_hostel_id) then
    return;
  end if;
  for v_id in
    select id from public.allocations
    where hostel_id = p_hostel_id
      and start_date <= v_today
      and (end_date is null or end_date >= (date_trunc('month', v_today) - interval '1 month')::date)
  loop
    perform public.sync_allocation_rent(v_id, v_today);
  end loop;
end;
$$;

-- Re-bill a stay whenever it is created or its dates or rent change.
create or replace function public.allocations_sync_rent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.is_finance_staff(new.hostel_id) then
    perform public.sync_allocation_rent(new.id, public.hostel_today(new.hostel_id));
  end if;
  return new;
end;
$$;
create trigger allocations_sync_rent
  after insert or update of start_date, end_date, monthly_rent on public.allocations
  for each row execute function public.allocations_sync_rent();

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------
-- Advance still held for a student: advance received - refunded - used against dues.
create or replace function public.advance_held(p_student_id uuid)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(case
           when purpose = 'advance' then amount
           when purpose = 'advance_refund' then -amount
           when method = 'advance' then -amount
           else 0 end), 0)
  from public.payments
  where student_id = p_student_id and voided_at is null;
$$;

create or replace function public.record_payment(
  p_student_id uuid,
  p_amount     numeric,
  p_paid_on    date,
  p_method     text,
  p_purpose    text default 'dues',
  p_note       text default null
)
returns table (id uuid, receipt_no int)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_hostel uuid;
  v_receipt int;
  v_id uuid;
begin
  select s.hostel_id into v_hostel from public.students s where s.id = p_student_id;
  if v_hostel is null or not public.is_finance_staff(v_hostel) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an amount above zero';
  end if;
  if p_method = 'advance' and p_purpose <> 'dues' then
    raise exception 'The advance can only be used to pay dues';
  end if;
  if (p_method = 'advance' or p_purpose = 'advance_refund') and p_amount > public.advance_held(p_student_id) then
    raise exception 'Only % is left in this resident''s advance', public.advance_held(p_student_id);
  end if;

  insert into public.hostel_counters as c (hostel_id, last_receipt) values (v_hostel, 1)
  on conflict (hostel_id) do update set last_receipt = c.last_receipt + 1
  returning c.last_receipt into v_receipt;

  insert into public.payments (hostel_id, student_id, receipt_no, purpose, method, amount, paid_on, note)
  values (v_hostel, p_student_id, v_receipt, p_purpose, p_method, p_amount, p_paid_on, nullif(trim(p_note), ''))
  returning payments.id into v_id;

  return query select v_id, v_receipt;
end;
$$;

-- Cancel a payment entered by mistake. It stays on record, marked void.
create or replace function public.void_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hostel uuid;
begin
  select hostel_id into v_hostel from public.payments where id = p_payment_id and voided_at is null;
  if v_hostel is null then
    raise exception 'Payment not found or already void';
  end if;
  if not public.has_hostel_role(v_hostel, array['owner','manager']::public.app_role[]) then
    raise exception 'Only an owner or manager can void a payment' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'Give a reason';
  end if;
  update public.payments
  set voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason)
  where id = p_payment_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reporting
-- ---------------------------------------------------------------------------
-- One row per student who has ever been billed or paid.
-- oldest_unpaid_due: due date of the oldest charge not yet covered (payments go to the oldest first).
create or replace function public.student_balances(p_hostel_id uuid)
returns table (student_id uuid, billed numeric, paid numeric, balance numeric, advance numeric, oldest_unpaid_due date)
language sql
stable
security invoker
set search_path = ''
as $$
  with ch as (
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
  bill as (
    select ch.student_id, sum(ch.amount) as billed from ch group by ch.student_id
  )
  select s.id,
         coalesce(b.billed, 0),
         coalesce(pay.paid, 0),
         coalesce(b.billed, 0) - coalesce(pay.paid, 0),
         coalesce(pay.advance, 0),
         (select min(ch.due_date) from ch where ch.student_id = s.id and ch.running > coalesce(pay.paid, 0))
  from public.students s
  left join bill b on b.student_id = s.id
  left join pay on pay.student_id = s.id
  where s.hostel_id = p_hostel_id
    and (b.student_id is not null or pay.student_id is not null)
    and public.is_finance_staff(p_hostel_id);
$$;

-- Totals for a month (any day in it): billed rent/damages, money collected, and current outstanding.
create or replace function public.finance_summary(p_hostel_id uuid, p_month date)
returns table (billed numeric, collected numeric, refunded numeric, outstanding numeric, advance_held numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  with m as (
    select date_trunc('month', p_month)::date as start,
           (date_trunc('month', p_month) + interval '1 month - 1 day')::date as finish
  )
  select
    (select coalesce(sum(c.amount), 0) from public.charges c, m
      where c.hostel_id = p_hostel_id and c.due_date between m.start and m.finish),
    (select coalesce(sum(p.amount), 0) from public.payments p, m
      where p.hostel_id = p_hostel_id and p.voided_at is null and p.method <> 'advance'
        and p.purpose in ('dues', 'advance') and p.paid_on between m.start and m.finish),
    (select coalesce(sum(p.amount), 0) from public.payments p, m
      where p.hostel_id = p_hostel_id and p.voided_at is null and p.purpose = 'advance_refund'
        and p.paid_on between m.start and m.finish),
    (select coalesce(sum(greatest(b.balance, 0)), 0) from public.student_balances(p_hostel_id) b),
    (select coalesce(sum(b.advance), 0) from public.student_balances(p_hostel_id) b)
  where public.is_finance_staff(p_hostel_id);
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant execute on function public.is_finance_staff(uuid)                                  to authenticated;
grant execute on function public.hostel_today(uuid)                                      to authenticated;
grant execute on function public.sync_allocation_rent(uuid, date)                        to authenticated;
grant execute on function public.ensure_rent(uuid)                                       to authenticated;
grant execute on function public.advance_held(uuid)                                      to authenticated;
grant execute on function public.record_payment(uuid, numeric, date, text, text, text)  to authenticated;
grant execute on function public.void_payment(uuid, text)                                to authenticated;
grant execute on function public.student_balances(uuid)                                  to authenticated;
grant execute on function public.finance_summary(uuid, date)                             to authenticated;
revoke execute on function public.sync_allocation_rent(uuid, date)                       from anon, public;
revoke execute on function public.ensure_rent(uuid)                                      from anon, public;
revoke execute on function public.advance_held(uuid)                                     from anon, public;
revoke execute on function public.record_payment(uuid, numeric, date, text, text, text) from anon, public;
revoke execute on function public.void_payment(uuid, text)                               from anon, public;
revoke execute on function public.student_balances(uuid)                                 from anon, public;
revoke execute on function public.finance_summary(uuid, date)                            from anon, public;

-- Bill stays that already exist.
do $$
declare
  r record;
begin
  for r in select a.id, a.hostel_id from public.allocations a loop
    perform public.sync_allocation_rent(r.id, public.hostel_today(r.hostel_id));
  end loop;
end;
$$;
