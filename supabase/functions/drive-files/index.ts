// ID-proof photos, stored only in the resident's Drive folder.
//   POST {action: 'upload', student_id, base64, mime_type}  (owner/manager) -> {id}
//   POST {action: 'get', file_id}                            (staff)         -> {data_url}
//   POST {action: 'delete', file_id}                         (owner/manager)
import { accessTokenFor, download, trash, upload } from '../_shared/google.ts';
import { ensureHostelDrive, ensureStudentFolder, studentFolderName } from '../_shared/sync.ts';
import { admin, callerFrom, hasHostelRole, HttpError, json, serve } from '../_shared/supabase.ts';

const MANAGERS = ['owner', 'manager'];
const MAX_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const { client, userId } = await callerFrom(req);
  const body = (await req.json()) as {
    action?: string;
    student_id?: string;
    base64?: string;
    mime_type?: string;
    file_id?: string;
  };

  if (body.action === 'upload') {
    // Reading the student through the caller's client proves they can see it.
    const { data: student, error } = await client
      .from('students')
      .select('id, hostel_id, full_name, id_proof_type')
      .eq('id', body.student_id ?? '')
      .maybeSingle();
    if (error) throw error;
    if (!student) throw new HttpError(404, 'Resident not found.');
    if (!(await hasHostelRole(client, student.hostel_id, MANAGERS))) {
      throw new HttpError(403, 'Only owners and managers can add ID proofs.');
    }
    const mime = (body.mime_type ?? 'image/jpeg').toLowerCase();
    const ext = TYPES[mime];
    if (!ext) throw new HttpError(400, 'Use a JPEG, PNG, WebP or HEIC photo.');
    if (!body.base64) throw new HttpError(400, 'No photo was sent.');
    const bytes = Uint8Array.from(atob(body.base64), (c) => c.charCodeAt(0));
    if (bytes.length > MAX_BYTES) throw new HttpError(413, 'The photo is larger than 10 MB.');

    const h = await ensureHostelDrive(student.hostel_id);
    const { data: place } = await admin.rpc('drive_student_place', { p_student_id: student.id });
    const { data: known } = await admin
      .from('drive_students')
      .select('folder_id, folder_name')
      .eq('student_id', student.id)
      .maybeSingle();
    const folderId = await ensureStudentFolder(
      h,
      student.id,
      studentFolderName(student.full_name, (place as string | null) ?? null, student.id),
      known,
      true,
    );
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '');
    const name = `${student.id_proof_type || 'ID proof'} ${stamp}.${ext}`;
    const driveId = await upload(h.token, name, mime, bytes, folderId);
    const { data: row, error: insErr } = await admin
      .from('id_proof_files')
      .insert({
        hostel_id: student.hostel_id,
        student_id: student.id,
        drive_file_id: driveId,
        file_name: name,
        mime_type: mime,
        uploaded_by: userId,
      })
      .select('id')
      .single();
    if (insErr) throw insErr;
    await admin.from('drive_hostels').update({ dirty_since: new Date().toISOString() }).eq('hostel_id', student.hostel_id);
    return json({ id: row.id });
  }

  if (body.action === 'get' || body.action === 'delete') {
    const { data: file, error } = await client
      .from('id_proof_files')
      .select('id, hostel_id, drive_file_id, mime_type')
      .eq('id', body.file_id ?? '')
      .maybeSingle();
    if (error) throw error;
    if (!file) throw new HttpError(404, 'Photo not found.');
    const { data: hostel, error: hErr } = await admin.from('hostels').select('org_id').eq('id', file.hostel_id).single();
    if (hErr) throw hErr;
    const token = await accessTokenFor(hostel.org_id);

    if (body.action === 'get') {
      let bytes: Uint8Array;
      try {
        bytes = await download(token, file.drive_file_id);
      } catch {
        throw new HttpError(404, 'This photo is no longer in the linked Google Drive.');
      }
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return json({ data_url: `data:${file.mime_type};base64,${btoa(binary)}` });
    }

    if (!(await hasHostelRole(client, file.hostel_id, MANAGERS))) {
      throw new HttpError(403, 'Only owners and managers can remove ID proofs.');
    }
    await trash(token, file.drive_file_id);
    await admin.from('id_proof_files').delete().eq('id', file.id);
    await admin.from('drive_hostels').update({ dirty_since: new Date().toISOString() }).eq('hostel_id', file.hostel_id);
    return json({ ok: true });
  }

  throw new HttpError(400, 'Unknown action');
});
