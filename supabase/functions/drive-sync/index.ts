// Syncs hostels to Google Drive and Sheets.
//   pg_cron (every minute, header x-cron-secret): syncs whichever hostels are due.
//   App "Sync now" (signed in, staff): POST {hostel_id} syncs that hostel right away.
import { runSync } from '../_shared/sync.ts';
import { admin, callerFrom, HttpError, json, serve } from '../_shared/supabase.ts';

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

  const cronSecret = req.headers.get('x-cron-secret');
  if (cronSecret) {
    const { data: ok, error } = await admin.rpc('drive_cron_secret_ok', { p_secret: cronSecret });
    if (error) throw error;
    if (!ok) throw new HttpError(401, 'Bad cron secret');
    return json({ results: await runSync() });
  }

  const { client } = await callerFrom(req);
  const { hostel_id } = (await req.json()) as { hostel_id?: string };
  if (!hostel_id) throw new HttpError(400, 'hostel_id is required');
  const { data: staff, error } = await client.rpc('is_hostel_staff', { p_hostel_id: hostel_id });
  if (error) throw error;
  if (!staff) throw new HttpError(403, 'You are not staff at this hostel.');

  const results = await runSync(hostel_id);
  if (results.length === 0) {
    throw new HttpError(409, 'A sync is already running, or Google Drive is not connected.');
  }
  const r = results[0];
  if (!r.ok) throw new HttpError(502, r.error ?? 'Sync failed');
  return json({ ok: true });
});
