import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing secret ${name}. See docs/SETUP.md (Google Drive).`);
  return value;
}

export const SUPABASE_URL = env('SUPABASE_URL');

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
  const key = keys.default ?? Object.values(keys)[0];
  if (!key) throw new Error('No service key in the function environment');
  return key;
}

function anonKey(): string {
  const legacy = Deno.env.get('SUPABASE_ANON_KEY');
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}') as Record<string, string>;
  const key = keys.default ?? Object.values(keys)[0];
  if (!key) throw new Error('No publishable key in the function environment');
  return key;
}

/** Bypasses RLS. Only use after checking the caller's access. */
export const admin: SupabaseClient = createClient(SUPABASE_URL, serviceKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** A client acting as the signed-in caller (RLS applies), plus their user id. */
export async function callerFrom(req: Request): Promise<{ client: SupabaseClient; userId: string }> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sign in first.');
  const client = createClient(SUPABASE_URL, anonKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Your session has expired. Sign in again.');
  return { client, userId: data.user.id };
}

/** True when the caller has one of `roles` in the hostel (checked through RLS-safe helper). */
export async function hasHostelRole(client: SupabaseClient, hostelId: string, roles: string[]) {
  const { data, error } = await client.rpc('has_hostel_role', { p_hostel_id: hostelId, p_roles: roles });
  if (error) throw error;
  return data === true;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

/** Wraps a handler: CORS preflight, JSON errors. */
export function serve(handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    try {
      return await handler(req);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      const message = e instanceof Error ? e.message : String(e);
      if (status === 500) console.error(e);
      return json({ error: message }, status);
    }
  });
}
