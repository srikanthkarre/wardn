// Google OAuth, Drive and Sheets over plain fetch (no Google SDK in Deno).
import { admin, env, HttpError, SUPABASE_URL } from './supabase.ts';

export const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive.file'];
export const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/google-auth/callback`;
const FOLDER = 'application/vnd.google-apps.folder';
const SHEET = 'application/vnd.google-apps.spreadsheet';

/** Thrown when Google no longer accepts the stored token; the org has to reconnect. */
export class GoogleAccessLost extends Error {}

export class GoogleError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------
export function authUrl(state: string) {
  const params = new URLSearchParams({
    client_id: env('GOOGLE_CLIENT_ID'),
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string; scope?: string; error?: string };

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('GOOGLE_CLIENT_ID'),
      client_secret: env('GOOGLE_CLIENT_SECRET'),
      ...body,
    }),
  });
  const data = (await res.json()) as TokenResponse;
  if (!res.ok) {
    if (data.error === 'invalid_grant') throw new GoogleAccessLost('Google access was removed. Reconnect Google Drive.');
    throw new GoogleError(res.status, `Google sign-in failed: ${data.error ?? res.status}`);
  }
  return data;
}

export function exchangeCode(code: string) {
  return tokenRequest({ code, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' });
}

export async function googleEmail(accessToken: string): Promise<string | null> {
  const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { email?: string };
  return data.email ?? null;
}

export async function revoke(token: string) {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(
    () => undefined,
  );
}

/** A valid access token for the organization, refreshed when needed. */
export async function accessTokenFor(orgId: string): Promise<string> {
  const { data: tok, error } = await admin.from('drive_tokens').select('*').eq('org_id', orgId).maybeSingle();
  if (error) throw error;
  if (!tok) throw new HttpError(409, 'Google Drive is not connected.');
  if (tok.access_token && tok.access_expires_at && new Date(tok.access_expires_at).getTime() > Date.now() + 60_000) {
    return tok.access_token as string;
  }
  try {
    const fresh = await tokenRequest({ refresh_token: tok.refresh_token, grant_type: 'refresh_token' });
    await admin
      .from('drive_tokens')
      .update({
        access_token: fresh.access_token,
        access_expires_at: new Date(Date.now() + fresh.expires_in * 1000).toISOString(),
      })
      .eq('org_id', orgId);
    return fresh.access_token;
  } catch (e) {
    if (e instanceof GoogleAccessLost) {
      await admin.from('drive_connections').update({ status: 'error', last_error: e.message }).eq('org_id', orgId);
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Drive
// ---------------------------------------------------------------------------
async function google(token: string, url: string, init: RequestInit = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    let message = `${res.status}`;
    try {
      const body = await res.json();
      message = body?.error?.message ?? message;
    } catch {
      // not JSON
    }
    if (res.status === 401) throw new GoogleAccessLost('Google access was removed. Reconnect Google Drive.');
    if (res.status === 403 && /storage quota/i.test(message)) {
      throw new GoogleError(403, 'The Google Drive is full. Free up space or upgrade the Google account.');
    }
    throw new GoogleError(res.status, `Google: ${message}`);
  }
  return res;
}

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

/** The file's name, or null if it is gone, trashed, or no longer reachable by this app. */
export async function fileName(token: string, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  try {
    const res = await google(token, `${DRIVE}/${id}?fields=id,name,trashed`);
    const f = (await res.json()) as { name: string; trashed: boolean };
    return f.trashed ? null : f.name;
  } catch (e) {
    if (e instanceof GoogleError && (e.status === 404 || e.status === 403)) return null;
    throw e;
  }
}

export async function createFile(token: string, name: string, mimeType: string, parent?: string | null) {
  const res = await google(token, `${DRIVE}?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType, parents: parent ? [parent] : undefined }),
  });
  return ((await res.json()) as { id: string }).id;
}

export const createFolder = (token: string, name: string, parent?: string | null) =>
  createFile(token, name, FOLDER, parent);
export const createSheetFile = (token: string, name: string, parent: string) => createFile(token, name, SHEET, parent);

export async function rename(token: string, id: string, name: string) {
  await google(token, `${DRIVE}/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

/** Folder `id` if it still exists (renamed to `name` if needed), else a new folder. */
export async function ensureFolder(token: string, id: string | null, name: string, parent: string | null) {
  const current = await fileName(token, id);
  if (current === null) return createFolder(token, name, parent);
  if (current !== name) await rename(token, id!, name);
  return id!;
}

export async function upload(token: string, name: string, mimeType: string, bytes: Uint8Array, parent: string) {
  const boundary = `wardn${crypto.randomUUID()}`;
  const head = new TextEncoder().encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, parents: [parent] }) +
      `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
  );
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  const res = await google(token, `${UPLOAD}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return ((await res.json()) as { id: string }).id;
}

export async function download(token: string, id: string) {
  const res = await google(token, `${DRIVE}/${id}?alt=media`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function trash(token: string, id: string) {
  try {
    await google(token, `${DRIVE}/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
  } catch (e) {
    if (!(e instanceof GoogleError && e.status === 404)) throw e;
  }
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
export type Cell = string | number | null;

async function tabList(token: string, sheetId: string) {
  const res = await google(token, `${SHEETS}/${sheetId}?fields=sheets.properties(sheetId,title)`);
  const { sheets } = (await res.json()) as { sheets: { properties: { sheetId: number; title: string } }[] };
  return sheets.map((s) => s.properties);
}

/** Make sure the spreadsheet has these tabs (renaming the default "Sheet1"), with a bold, frozen header. */
export async function ensureTabs(token: string, sheetId: string, titles: string[]) {
  const existing = await tabList(token, sheetId);
  const requests: unknown[] = [];
  const missing = titles.filter((t) => !existing.some((e) => e.title === t));
  const spare = existing.find((e) => !titles.includes(e.title) && /^Sheet\d+$/.test(e.title));
  missing.forEach((title, i) => {
    if (i === 0 && spare) {
      requests.push({ updateSheetProperties: { properties: { sheetId: spare.sheetId, title }, fields: 'title' } });
    } else {
      requests.push({ addSheet: { properties: { title } } });
    }
  });
  if (requests.length) {
    await google(token, `${SHEETS}/${sheetId}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    });
    const props = (await tabList(token, sheetId)).filter((p) => missing.includes(p.title));
    await google(token, `${SHEETS}/${sheetId}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: props.flatMap((p) => [
          {
            updateSheetProperties: {
              properties: { sheetId: p.sheetId, gridProperties: { frozenRowCount: 1 } },
              fields: 'gridProperties.frozenRowCount',
            },
          },
          {
            repeatCell: {
              range: { sheetId: p.sheetId, startRowIndex: 0, endRowIndex: 1 },
              cell: { userEnteredFormat: { textFormat: { bold: true } } },
              fields: 'userEnteredFormat.textFormat.bold',
            },
          },
        ]),
      }),
    });
  }
}

/** Replace each tab's contents with `rows` (first row = header). */
export async function writeTabs(token: string, sheetId: string, tabs: { title: string; rows: Cell[][] }[]) {
  await google(token, `${SHEETS}/${sheetId}/values:batchClear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ranges: tabs.map((t) => `'${t.title}'`) }),
  });
  await google(token, `${SHEETS}/${sheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: tabs.map((t) => ({ range: `'${t.title}'!A1`, values: t.rows.map((r) => r.map((c) => c ?? '')) })),
    }),
  });
}

export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;
export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}`;
