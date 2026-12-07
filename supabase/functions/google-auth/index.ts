// Links or unlinks an organization's Google account.
//   POST {action: 'start', org_id, return_url}  (owner)  -> {url} to open in a browser
//   GET  /google-auth/callback?code&state      (Google redirects here) -> back to return_url
//   POST {action: 'disconnect', org_id}         (owner)
import { authUrl, exchangeCode, googleEmail, revoke } from '../_shared/google.ts';
import { admin, callerFrom, env, HttpError, json, serve, SUPABASE_URL } from '../_shared/supabase.ts';

const STATE_TTL_MS = 10 * 60 * 1000;

serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET' && url.pathname.endsWith('/callback')) return callback(url);
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

  const body = (await req.json()) as { action?: string; org_id?: string; return_url?: string };
  const { client, userId } = await callerFrom(req);
  if (!body.org_id) throw new HttpError(400, 'org_id is required');
  await requireOwner(client, userId, body.org_id);

  if (body.action === 'start') {
    const returnUrl = body.return_url ?? '';
    if (!allowedReturn(returnUrl)) throw new HttpError(400, `Return address not allowed: ${returnUrl}`);
    const state = await sign({ o: body.org_id, u: userId, r: returnUrl, e: Date.now() + STATE_TTL_MS });
    return json({ url: authUrl(state) });
  }

  if (body.action === 'disconnect') {
    const { data: tok } = await admin.from('drive_tokens').select('refresh_token').eq('org_id', body.org_id).maybeSingle();
    if (tok?.refresh_token) await revoke(tok.refresh_token);
    await admin.from('drive_tokens').delete().eq('org_id', body.org_id);
    await admin
      .from('drive_connections')
      .update({ status: 'disconnected', last_error: null })
      .eq('org_id', body.org_id);
    return json({ ok: true });
  }

  throw new HttpError(400, 'Unknown action');
});

async function requireOwner(client: Awaited<ReturnType<typeof callerFrom>>['client'], userId: string, orgId: string) {
  const { data, error } = await client
    .from('memberships')
    .select('id, hostel:hostels!inner(org_id)')
    .eq('user_id', userId)
    .eq('role', 'owner')
    .eq('hostel.org_id', orgId)
    .limit(1);
  if (error) throw error;
  if (!data?.length) throw new HttpError(403, 'Only an owner can connect or disconnect Google Drive.');
}

async function callback(url: URL): Promise<Response> {
  let state: { o: string; u: string; r: string; e: number };
  try {
    state = await verify(url.searchParams.get('state') ?? '');
  } catch {
    return new Response('This sign-in link is invalid or has expired. Go back to the app and try again.', {
      status: 400,
    });
  }
  const back = (params: Record<string, string>) => {
    const to = new URL(state.r);
    for (const [k, v] of Object.entries(params)) to.searchParams.set(k, v);
    return Response.redirect(to.toString(), 302);
  };

  const googleError = url.searchParams.get('error');
  if (googleError) return back({ drive: 'cancelled' });
  const code = url.searchParams.get('code');
  if (!code) return back({ drive: 'error', message: 'Google did not return a sign-in code.' });

  try {
    const tokens = await exchangeCode(code);
    if (!tokens.scope?.includes('drive.file')) {
      return back({ drive: 'error', message: 'Allow Wardn to see and manage its own Drive files, then try again.' });
    }
    if (!tokens.refresh_token) {
      return back({ drive: 'error', message: 'Google did not grant offline access. Try again.' });
    }
    const email = await googleEmail(tokens.access_token);

    const { data: previous } = await admin
      .from('drive_connections')
      .select('google_email')
      .eq('org_id', state.o)
      .maybeSingle();
    const { data: old } = await admin.from('drive_tokens').select('refresh_token').eq('org_id', state.o).maybeSingle();
    if (old?.refresh_token && old.refresh_token !== tokens.refresh_token) await revoke(old.refresh_token);

    await admin.from('drive_tokens').upsert({
      org_id: state.o,
      refresh_token: tokens.refresh_token,
      access_token: tokens.access_token,
      access_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    });

    const sameAccount = previous && previous.google_email === email;
    const { data: hostels } = await admin.from('hostels').select('id').eq('org_id', state.o);
    const hostelIds = (hostels ?? []).map((h) => h.id as string);
    if (!sameAccount && hostelIds.length) {
      // A different Google account: its Drive has none of the old folders.
      await admin
        .from('drive_hostels')
        .update({ folder_id: null, residents_folder_id: null, sheets_folder_id: null, sheet_id: null })
        .in('hostel_id', hostelIds);
      await admin.from('drive_students').delete().in('hostel_id', hostelIds);
    }
    await admin.from('drive_connections').upsert({
      org_id: state.o,
      google_email: email,
      status: 'connected',
      last_error: null,
      connected_by: state.u,
      connected_at: new Date().toISOString(),
      ...(sameAccount ? {} : { root_folder_id: null }),
    });
    if (hostelIds.length) {
      await admin
        .from('drive_hostels')
        .upsert(hostelIds.map((id) => ({ hostel_id: id })), { onConflict: 'hostel_id', ignoreDuplicates: true });
      await admin
        .from('drive_hostels')
        .update({ dirty_since: new Date().toISOString(), last_error: null })
        .in('hostel_id', hostelIds);
    }
    const { error: cronError } = await admin.rpc('drive_ensure_cron', { p_project_url: SUPABASE_URL });
    if (cronError) console.error('drive_ensure_cron', cronError);

    return back({ drive: 'connected' });
  } catch (e) {
    console.error(e);
    return back({ drive: 'error', message: e instanceof Error ? e.message : 'Could not connect Google Drive.' });
  }
}

// ---------------------------------------------------------------------------
// Return addresses: the app's own scheme, Expo Go, local web, and any origins in
// ALLOWED_WEB_ORIGINS (comma-separated, e.g. https://app.example.com).
// ---------------------------------------------------------------------------
function allowedReturn(value: string) {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (['wardn:', 'exp:', 'exps:'].includes(u.protocol)) return true;
  if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname === 'localhost') return true;
  const origins = (Deno.env.get('ALLOWED_WEB_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return origins.includes(u.origin);
}

// ---------------------------------------------------------------------------
// Signed state (HMAC-SHA256 with STATE_SECRET) so the callback knows who started the flow.
// ---------------------------------------------------------------------------
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function hmacKey() {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env('STATE_SECRET')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

async function sign(payload: object) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), new TextEncoder().encode(body)));
  return `${body}.${b64url(sig)}`;
}

async function verify(state: string) {
  const [body, sig] = state.split('.');
  if (!body || !sig) throw new Error('bad state');
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(), fromB64url(sig), new TextEncoder().encode(body));
  if (!ok) throw new Error('bad signature');
  const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
  if (typeof payload.e !== 'number' || payload.e < Date.now()) throw new Error('expired');
  return payload as { o: string; u: string; r: string; e: number };
}
