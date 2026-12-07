// Builds and refreshes a hostel's Drive layout and Google Sheet:
//   Wardn/<hostel>/Residents/<name – room/bed – id>/
//   Wardn/<hostel>/Sheets/<hostel> – Residents & stats
import {
  accessTokenFor,
  type Cell,
  createSheetFile,
  ensureFolder,
  ensureTabs,
  fileName,
  folderUrl,
  rename,
  writeTabs,
} from './google.ts';
import { admin, HttpError } from './supabase.ts';

const ROOT_NAME = 'Wardn';
const RESIDENTS_TAB = 'Residents';
const STATS_TAB = 'Monthly stats';

type HostelDrive = {
  hostelId: string;
  orgId: string;
  name: string;
  token: string;
  folderId: string;
  residentsFolderId: string;
  sheetsFolderId: string;
  sheetId: string | null;
};

export function studentFolderName(fullName: string, place: string | null, studentId: string) {
  const clean = (s: string) => s.replace(/[\\/]/g, '-').trim();
  return `${clean(fullName)} – ${place ? clean(place) : 'No bed'} – ${studentId.slice(0, 6)}`;
}

/** Makes sure Wardn/<hostel>/{Residents,Sheets} exist (recreating or renaming as needed). */
export async function ensureHostelDrive(hostelId: string): Promise<HostelDrive> {
  const { data: hostel, error } = await admin.from('hostels').select('id, name, org_id').eq('id', hostelId).single();
  if (error) throw error;
  const { data: conn } = await admin.from('drive_connections').select('*').eq('org_id', hostel.org_id).maybeSingle();
  if (!conn || conn.status === 'disconnected') throw new HttpError(409, 'Google Drive is not connected.');
  const token = await accessTokenFor(hostel.org_id);

  const rootId = await ensureFolder(token, conn.root_folder_id, ROOT_NAME, null);
  if (rootId !== conn.root_folder_id) {
    await admin.from('drive_connections').update({ root_folder_id: rootId }).eq('org_id', hostel.org_id);
  }

  await admin.from('drive_hostels').upsert({ hostel_id: hostelId }, { onConflict: 'hostel_id', ignoreDuplicates: true });
  const { data: d, error: dErr } = await admin.from('drive_hostels').select('*').eq('hostel_id', hostelId).single();
  if (dErr) throw dErr;

  const folderId = await ensureFolder(token, d.folder_id, hostel.name, rootId);
  const residentsFolderId = await ensureFolder(token, d.residents_folder_id, 'Residents', folderId);
  const sheetsFolderId = await ensureFolder(token, d.sheets_folder_id, 'Sheets', folderId);
  if (
    folderId !== d.folder_id ||
    residentsFolderId !== d.residents_folder_id ||
    sheetsFolderId !== d.sheets_folder_id
  ) {
    await admin
      .from('drive_hostels')
      .update({ folder_id: folderId, residents_folder_id: residentsFolderId, sheets_folder_id: sheetsFolderId })
      .eq('hostel_id', hostelId);
  }
  // A new hostel folder means the resident folders were lost with the old one.
  if (folderId !== d.folder_id && d.folder_id) {
    await admin.from('drive_students').delete().eq('hostel_id', hostelId);
  }

  return {
    hostelId,
    orgId: hostel.org_id,
    name: hostel.name,
    token,
    folderId,
    residentsFolderId,
    sheetsFolderId,
    sheetId: d.sheet_id,
  };
}

/**
 * The resident's folder: existing (renamed if `name` changed), or created.
 * `verify` checks that a known folder still exists in Drive (use before uploading into it).
 */
export async function ensureStudentFolder(
  h: HostelDrive,
  studentId: string,
  name: string,
  known: { folder_id: string; folder_name: string } | null,
  verify: boolean,
) {
  if (known) {
    const exists = !verify || (await fileName(h.token, known.folder_id)) !== null;
    if (exists) {
      if (known.folder_name !== name) {
        try {
          await rename(h.token, known.folder_id, name);
        } catch {
          return createStudentFolder(h, studentId, name);
        }
        await admin.from('drive_students').update({ folder_name: name }).eq('student_id', studentId);
      }
      return known.folder_id;
    }
  }
  return createStudentFolder(h, studentId, name);
}

async function createStudentFolder(h: HostelDrive, studentId: string, name: string) {
  const id = await ensureFolder(h.token, null, name, h.residentsFolderId);
  await admin
    .from('drive_students')
    .upsert({ student_id: studentId, hostel_id: h.hostelId, folder_id: id, folder_name: name });
  return id;
}

type Resident = {
  id: string;
  full_name: string;
  state: string;
  room: string | null;
  bed: string | null;
  start_date: string | null;
  end_date: string | null;
  monthly_rent: number | null;
  deposit: number | null;
  balance: number;
  advance: number;
  unpaid_since: string | null;
  phone: string | null;
  email: string | null;
  gender: string | null;
  date_of_birth: string | null;
  id_proof_type: string | null;
  id_proof_number: string | null;
  institution: string | null;
  course_or_role: string | null;
  permanent_address: string | null;
  guardian_name: string | null;
  guardian_relation: string | null;
  guardian_phone: string | null;
  emergency_contact: string | null;
  id_photos: number;
  folder_id: string | null;
  folder_name: string | null;
};

type Month = {
  month: string;
  rent_billed: number;
  damages_billed: number;
  collected: number;
  refunded: number;
  outstanding: number;
  beds: number;
  occupancy_pct: number;
  occupied_at_end: number;
  move_ins: number;
  move_outs: number;
};

const place = (r: Resident) => (r.room ? `${r.room}${r.bed ? `/${r.bed}` : ''}` : null);

/** Full refresh of one hostel: folders for every resident, then both sheet tabs. */
export async function syncHostel(hostelId: string) {
  const h = await ensureHostelDrive(hostelId);

  const { data, error } = await admin.rpc('drive_sheet_data', { p_hostel_id: hostelId });
  if (error) throw error;
  const residents = data.residents as Resident[];
  const months = data.months as Month[];

  // Resident folders. Existence isn't re-checked here (one Drive call per resident is too slow);
  // uploads verify the folder, and a missing hostel folder resets them all above.
  for (const r of residents) {
    const name = studentFolderName(r.full_name, place(r), r.id);
    const known = r.folder_id ? { folder_id: r.folder_id, folder_name: r.folder_name ?? '' } : null;
    r.folder_id = await ensureStudentFolder(h, r.id, name, known, false);
  }

  // The sheet.
  let sheetId = h.sheetId;
  const title = `${h.name} – Residents & stats`;
  const currentTitle = await fileName(h.token, sheetId);
  if (currentTitle === null) {
    sheetId = await createSheetFile(h.token, title, h.sheetsFolderId);
    await admin.from('drive_hostels').update({ sheet_id: sheetId }).eq('hostel_id', hostelId);
  } else if (currentTitle !== title) {
    await rename(h.token, sheetId!, title);
  }
  await ensureTabs(h.token, sheetId!, [RESIDENTS_TAB, STATS_TAB]);

  const residentRows: Cell[][] = [
    [
      'Name', 'Status', 'Room', 'Bed', 'Move-in', 'Last night', 'Monthly rent', 'Deposit', 'Balance due',
      'Advance held', 'Unpaid since', 'Phone', 'Email', 'Gender', 'Date of birth', 'ID proof type',
      'ID proof number', 'College / company', 'Course / role', 'Address', 'Guardian', 'Guardian relation',
      'Guardian phone', 'Emergency contact', 'ID photos', 'Drive folder', 'Resident id',
    ],
    ...residents.map((r) => [
      r.full_name, r.state, r.room, r.bed, r.start_date, r.end_date, r.monthly_rent, r.deposit, r.balance,
      r.advance, r.unpaid_since, r.phone, r.email, r.gender, r.date_of_birth, r.id_proof_type,
      r.id_proof_number, r.institution, r.course_or_role, r.permanent_address, r.guardian_name,
      r.guardian_relation, r.guardian_phone, r.emergency_contact, r.id_photos,
      r.folder_id ? folderUrl(r.folder_id) : null, r.id,
    ]),
  ];
  const statRows: Cell[][] = [
    [
      'Month', 'Rent billed', 'Damages billed', 'Collected', 'Refunded', 'Outstanding at month end', 'Beds',
      'Avg occupancy %', 'Occupied at month end', 'Move-ins', 'Move-outs',
    ],
    ...months.map((m) => [
      m.month, m.rent_billed, m.damages_billed, m.collected, m.refunded, m.outstanding, m.beds,
      m.occupancy_pct, m.occupied_at_end, m.move_ins, m.move_outs,
    ]),
  ];
  await writeTabs(h.token, sheetId!, [
    { title: RESIDENTS_TAB, rows: residentRows },
    { title: STATS_TAB, rows: statRows },
  ]);
}

/** Claims due hostels (or just `hostelId`) and syncs them; returns per-hostel results. */
export async function runSync(hostelId?: string) {
  const { data: claimed, error } = await admin.rpc('drive_claim_hostels', {
    p_hostel_id: hostelId ?? null,
    p_limit: 5,
  });
  if (error) throw error;
  const results: { hostel_id: string; ok: boolean; error?: string }[] = [];
  for (const c of (claimed ?? []) as { hostel_id: string; started_at: string }[]) {
    let message: string | null = null;
    try {
      await syncHostel(c.hostel_id);
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
      console.error(`sync ${c.hostel_id}:`, e);
    }
    await admin.rpc('drive_finish_sync', { p_hostel_id: c.hostel_id, p_started: c.started_at, p_error: message });
    results.push({ hostel_id: c.hostel_id, ok: message === null, ...(message ? { error: message } : {}) });
  }
  return results;
}
