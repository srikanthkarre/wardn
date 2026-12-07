import { useQuery, type QueryClient } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase';
import type {
  Bed,
  BedAvailability,
  BedStay,
  Charge,
  FinanceSummary,
  Payment,
  Room,
  Student,
  StudentBalance,
  StudentDetail,
  VacancyDay,
} from '@/lib/types';

export function useRooms(hostelId: string) {
  return useQuery({
    queryKey: ['rooms', hostelId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('rooms')
        .select('*')
        .eq('hostel_id', hostelId)
        .order('block', { nullsFirst: true })
        .order('number');
      if (error) throw error;
      return data as Room[];
    },
  });
}

/** Every bed in the hostel that is still in use (not retired), with its status. */
export function useBeds(hostelId: string) {
  return useQuery({
    queryKey: ['beds', hostelId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('beds')
        .select('id, room_id, label, status')
        .eq('hostel_id', hostelId)
        .neq('status', 'retired')
        .order('label');
      if (error) throw error;
      return data as Bed[];
    },
  });
}

export function useStudents(hostelId: string) {
  return useQuery({
    queryKey: ['students', hostelId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('id, hostel_id, full_name, phone, institution, status, allocations(start_date, end_date)')
        .eq('hostel_id', hostelId)
        .order('full_name');
      if (error) throw error;
      return data as Student[];
    },
  });
}

/** Beds with free/occupied state on a given day (YYYY-MM-DD, default today). */
export function useBedAvailability(hostelId: string, on?: string) {
  return useQuery({
    queryKey: ['bed-availability', hostelId, on ?? 'today'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('bed_availability', {
        p_hostel_id: hostelId,
        ...(on ? { p_on: on } : {}),
      });
      if (error) throw error;
      return data as BedAvailability[];
    },
  });
}

export function useStudent(studentId: string) {
  return useQuery({
    queryKey: ['student', studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('*, allocations(id, start_date, end_date, monthly_rent, deposit, bed:beds(label, room:rooms(number, block)))')
        .eq('id', studentId)
        .order('start_date', { referencedTable: 'allocations', ascending: false })
        .single();
      if (error) throw error;
      return data as unknown as StudentDetail;
    },
  });
}

/** Free/total beds per day from `from` to `to` (YYYY-MM-DD, inclusive). */
export function useVacancy(hostelId: string, from: string, to: string) {
  return useQuery({
    queryKey: ['vacancy', hostelId, from, to],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('vacancy_by_day', { p_hostel_id: hostelId, p_from: from, p_to: to });
      if (error) throw error;
      return data as VacancyDay[];
    },
  });
}

/** Stays that cover `from` or start later (YYYY-MM-DD). */
export function useStaysFrom(hostelId: string, from: string) {
  return useQuery({
    queryKey: ['stays', hostelId, from],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('allocations')
        .select('id, bed_id, student_id, start_date, end_date, student:students(full_name)')
        .eq('hostel_id', hostelId)
        .or(`end_date.is.null,end_date.gte.${from}`)
        .order('start_date');
      if (error) throw error;
      return data as unknown as BedStay[];
    },
  });
}

// Postgres numeric comes back as a string; turn the money columns into numbers.
const num = <T extends Record<string, unknown>>(row: T, keys: (keyof T)[]) => {
  const out = { ...row };
  for (const k of keys) out[k] = Number(row[k] ?? 0) as T[keyof T];
  return out;
};

/** Bill any rent due up to today (idempotent), so balances are current. */
async function ensureRent(hostelId: string) {
  const { error } = await supabase.rpc('ensure_rent', { p_hostel_id: hostelId });
  if (error) throw error;
}

/** Balance of every student who has been billed or has paid. */
export function useBalances(hostelId: string) {
  return useQuery({
    queryKey: ['balances', hostelId],
    queryFn: async () => {
      await ensureRent(hostelId);
      const { data, error } = await supabase.rpc('student_balances', { p_hostel_id: hostelId });
      if (error) throw error;
      return (data as StudentBalance[]).map((b) => num(b, ['billed', 'paid', 'balance', 'advance']));
    },
  });
}

/** Month totals; `month` is any day in it (YYYY-MM-DD). */
export function useFinanceSummary(hostelId: string, month: string) {
  return useQuery({
    queryKey: ['finance-summary', hostelId, month.slice(0, 7)],
    queryFn: async () => {
      await ensureRent(hostelId);
      const { data, error } = await supabase.rpc('finance_summary', { p_hostel_id: hostelId, p_month: month });
      if (error) throw error;
      const row = (data as FinanceSummary[])[0];
      return row ? num(row, ['billed', 'collected', 'refunded', 'outstanding', 'advance_held']) : null;
    },
  });
}

/** A student's charges and payments (newest first), for their account statement. */
export function useLedger(hostelId: string, studentId: string) {
  return useQuery({
    queryKey: ['ledger', studentId],
    queryFn: async () => {
      await ensureRent(hostelId);
      const [charges, payments] = await Promise.all([
        supabase
          .from('charges')
          .select('id, kind, description, period_start, period_end, amount, due_date, created_at')
          .eq('student_id', studentId)
          .order('due_date', { ascending: false }),
        supabase
          .from('payments')
          .select('id, receipt_no, purpose, method, amount, paid_on, note, created_at, voided_at, void_reason')
          .eq('student_id', studentId)
          .order('paid_on', { ascending: false })
          .order('receipt_no', { ascending: false }),
      ]);
      if (charges.error) throw charges.error;
      if (payments.error) throw payments.error;
      return {
        charges: (charges.data as Charge[]).map((c) => num(c, ['amount'])),
        payments: (payments.data as Payment[]).map((p) => num(p, ['amount'])),
      };
    },
  });
}

/** Refetch everything derived from rooms, beds, residents and allocations. */
export function invalidateHostelData(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'memberships' });
}
