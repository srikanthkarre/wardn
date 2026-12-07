import { useQuery } from '@tanstack/react-query';
import { FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import type { DriveConnection, DriveHostel, IdProofFile } from '@/lib/types';

export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;
export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}`;

/** Calls an Edge Function and returns its JSON, throwing the server's error message on failure. */
export async function callFunction<T>(name: string, body: object): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new Error(payload?.error ?? error.message);
    }
    throw error;
  }
  return data as T;
}

export function useDriveConnection(orgId: string) {
  return useQuery({
    queryKey: ['drive-connection', orgId],
    queryFn: async () => {
      const { data, error } = await supabase.from('drive_connections').select('*').eq('org_id', orgId).maybeSingle();
      if (error) throw error;
      return data as DriveConnection | null;
    },
  });
}

/** Sync state; polls while a change is waiting or a sync is running. */
export function useDriveHostel(hostelId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['drive-hostel', hostelId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('drive_hostels').select('*').eq('hostel_id', hostelId).maybeSingle();
      if (error) throw error;
      return data as DriveHostel | null;
    },
    refetchInterval: (q) => (q.state.data?.dirty_since || q.state.data?.sync_started_at ? 15_000 : false),
  });
}

export function useIdProofs(studentId: string) {
  return useQuery({
    queryKey: ['id-proofs', studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('id_proof_files')
        .select('id, file_name, created_at')
        .eq('student_id', studentId)
        .order('created_at');
      if (error) throw error;
      return data as IdProofFile[];
    },
  });
}

/** The photo itself, fetched from Drive through the server as a data URL. */
export function useIdProofImage(fileId: string) {
  return useQuery({
    queryKey: ['id-proof-image', fileId],
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    queryFn: async () => (await callFunction<{ data_url: string }>('drive-files', { action: 'get', file_id: fileId })).data_url,
  });
}
