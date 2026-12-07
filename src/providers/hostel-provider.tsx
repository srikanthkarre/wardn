import { useQuery } from '@tanstack/react-query';
import { createContext, use, useState, type PropsWithChildren } from 'react';

import { storage } from '@/lib/storage';
import { supabase } from '@/lib/supabase';
import type { Membership } from '@/lib/types';
import { useAuth } from '@/providers/auth-provider';

const ACTIVE_KEY = 'wardn.activeHostelId';

type HostelState = {
  memberships: Membership[];
  active: Membership | null;
  isLoading: boolean;
  error: Error | null;
  setActiveHostel: (hostelId: string) => void;
  refetch: () => Promise<unknown>;
};

const HostelContext = createContext<HostelState | null>(null);

export function HostelProvider({ children }: PropsWithChildren) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [activeId, setActiveId] = useState<string | null>(() => storage?.getItem(ACTIVE_KEY) ?? null);

  const query = useQuery({
    queryKey: ['memberships', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('memberships')
        .select('id, hostel_id, role, hostel:hostels(*)')
        .eq('user_id', userId!)
        .order('created_at');
      if (error) throw error;
      return data as unknown as Membership[];
    },
  });

  const memberships = query.data ?? [];
  const active = memberships.find((m) => m.hostel_id === activeId) ?? memberships[0] ?? null;

  const setActiveHostel = (hostelId: string) => {
    storage?.setItem(ACTIVE_KEY, hostelId);
    setActiveId(hostelId);
  };

  return (
    <HostelContext
      value={{
        memberships,
        active,
        isLoading: !!userId && query.isPending,
        error: query.error,
        setActiveHostel,
        refetch: query.refetch,
      }}>
      {children}
    </HostelContext>
  );
}

export function useHostel() {
  const ctx = use(HostelContext);
  if (!ctx) throw new Error('useHostel must be used inside HostelProvider');
  return ctx;
}

/** The active hostel; only call inside screens that require one. */
export function useActiveHostel() {
  const { active } = useHostel();
  if (!active) throw new Error('No active hostel');
  return active;
}
