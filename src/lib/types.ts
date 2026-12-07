// Hand-written row types for the tables the app uses so far.
// Later: generate them with `npx supabase gen types typescript --linked > src/lib/database.types.ts`.

export type AppRole = 'owner' | 'manager' | 'accountant' | 'mess_staff' | 'resident' | 'guardian';

export const STAFF_ROLES: AppRole[] = ['owner', 'manager', 'accountant', 'mess_staff'];

/** Roles that can change rooms, beds and residents. */
export const MANAGER_ROLES: AppRole[] = ['owner', 'manager'];

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: 'Owner',
  manager: 'Manager',
  accountant: 'Accountant',
  mess_staff: 'Mess staff',
  resident: 'Resident',
  guardian: 'Guardian',
};

export type Hostel = {
  id: string;
  org_id: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  hostel_type: 'boys' | 'girls' | 'co-ed';
  currency: string;
  timezone: string;
};

export type Membership = {
  id: string;
  hostel_id: string;
  role: AppRole;
  hostel: Hostel;
};

export type Room = {
  id: string;
  hostel_id: string;
  block: string | null;
  floor: number | null;
  number: string;
  sharing: number;
  is_ac: boolean;
  monthly_rent: number;
  notes: string | null;
};

export type BedStatus = 'active' | 'maintenance' | 'blocked';

export const BED_STATUS_LABELS: Record<BedStatus, string> = {
  active: 'In use',
  maintenance: 'Under maintenance',
  blocked: 'Blocked',
};

/** A bed row (retired beds are never loaded). */
export type Bed = {
  id: string;
  room_id: string;
  label: string;
  status: BedStatus;
};

export type StudentStatus = 'applied' | 'active' | 'left';

export type Stay = { start_date: string; end_date: string | null };

export type Student = {
  id: string;
  hostel_id: string;
  full_name: string;
  phone: string | null;
  institution: string | null;
  status: StudentStatus;
  allocations: Stay[];
};

export type StudentDetail = Omit<Student, 'allocations'> & {
  email: string | null;
  gender: 'male' | 'female' | 'other' | null;
  date_of_birth: string | null;
  id_proof_type: string | null;
  id_proof_number: string | null;
  course_or_role: string | null;
  permanent_address: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  guardian_relation: string | null;
  emergency_contact: string | null;
  allocations: (Stay & {
    id: string;
    monthly_rent: number;
    deposit: number;
    bed: { label: string; room: { number: string; block: string | null } };
  })[];
};

export type BedAvailability = {
  bed_id: string;
  room_id: string;
  room_number: string;
  block: string | null;
  floor: number | null;
  bed_label: string;
  is_free: boolean;
  student_id: string | null;
  student_name: string | null;
  occupied_until: string | null;
};

export type VacancyDay = {
  day: string;
  total_beds: number;
  free_beds: number;
};

export type ResidentState = 'upcoming' | 'living' | 'left';

export const RESIDENT_STATE_LABELS: Record<ResidentState, string> = {
  upcoming: 'Moving in soon',
  living: 'Living here',
  left: 'Moved out',
};

/** Where a resident stands on `today` (YYYY-MM-DD), from their stays. */
export function residentState(stays: Stay[], today: string): ResidentState {
  if (stays.some((a) => a.start_date <= today && (a.end_date === null || a.end_date >= today))) return 'living';
  if (stays.some((a) => a.start_date > today)) return 'upcoming';
  return 'left';
}

/** A stay as listed for planning: who is in which bed, when. */
export type BedStay = {
  id: string;
  bed_id: string;
  student_id: string;
  start_date: string;
  end_date: string | null;
  student: { full_name: string };
};

/** Roles that handle money: dues, payments, damages. */
export const FINANCE_ROLES: AppRole[] = ['owner', 'manager', 'accountant'];

export type PaymentMethod = 'cash' | 'upi' | 'bank' | 'card' | 'advance';
export type PaymentPurpose = 'dues' | 'advance' | 'advance_refund';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  bank: 'Bank transfer',
  card: 'Card',
  advance: 'From advance',
};

export type Charge = {
  id: string;
  kind: 'rent' | 'damage';
  description: string | null;
  period_start: string | null;
  period_end: string | null;
  amount: number;
  due_date: string;
  created_at: string;
};

export type Payment = {
  id: string;
  receipt_no: number;
  purpose: PaymentPurpose;
  method: PaymentMethod;
  amount: number;
  paid_on: string;
  note: string | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
};

export type StudentBalance = {
  student_id: string;
  billed: number;
  paid: number;
  /** Positive = owes; negative = paid ahead. */
  balance: number;
  advance: number;
  oldest_unpaid_due: string | null;
};

export type FinanceSummary = {
  billed: number;
  collected: number;
  refunded: number;
  outstanding: number;
  advance_held: number;
};

/** The organization's linked Google account (no tokens: those stay on the server). */
export type DriveConnection = {
  org_id: string;
  google_email: string | null;
  root_folder_id: string | null;
  status: 'connected' | 'error' | 'disconnected';
  last_error: string | null;
  connected_at: string;
};

/** A hostel's Drive folders, sheet and sync state. */
export type DriveHostel = {
  hostel_id: string;
  folder_id: string | null;
  sheet_id: string | null;
  dirty_since: string | null;
  sync_started_at: string | null;
  last_synced_at: string | null;
  last_error: string | null;
};

/** An ID-proof photo kept in the resident's Drive folder. */
export type IdProofFile = {
  id: string;
  file_name: string;
  created_at: string;
};
