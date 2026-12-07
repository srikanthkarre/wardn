import { useState } from 'react';

import { Choice } from '@/components/ui/choice';
import type { BedOnDay } from '@/hooks/use-beds-on-day';
import type { Room } from '@/lib/types';

type Filters = { ac: 'all' | 'ac' | 'non-ac'; sharing: 'all' | number; floor: 'all' | number };

export function useRoomFilters() {
  const [filters, setFilters] = useState<Filters>({ ac: 'all', sharing: 'all', floor: 'all' });
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const matches = (room: Room, bedCount: number) =>
    (filters.ac === 'all' || room.is_ac === (filters.ac === 'ac')) &&
    (filters.sharing === 'all' || bedCount === filters.sharing) &&
    (filters.floor === 'all' || room.floor === filters.floor);
  return { filters, set, matches };
}

type Props = {
  rooms: Room[];
  bedsByRoom: Map<string, BedOnDay[]>;
  state: ReturnType<typeof useRoomFilters>;
};

/**
 * Type / sharing / floor filters. Options come from the rooms the hostel actually has,
 * and a filter is hidden when there is nothing to choose.
 */
export function RoomFilters({ rooms, bedsByRoom, state }: Props) {
  const { filters, set } = state;
  const size = (r: Room) => bedsByRoom.get(r.id)?.length ?? 0;

  const sizes = [...new Set(rooms.map(size))].filter(Boolean).sort((a, b) => a - b);
  const floors = [...new Set(rooms.map((r) => r.floor).filter((f): f is number => f !== null))].sort((a, b) => a - b);
  const hasAc = rooms.some((r) => r.is_ac);
  const hasNonAc = rooms.some((r) => !r.is_ac);

  return (
    <>
      {hasAc && hasNonAc ? (
        <Choice
          label="Type"
          options={[
            { value: 'all', label: 'Any' },
            { value: 'ac', label: 'AC' },
            { value: 'non-ac', label: 'Non-AC' },
          ]}
          value={filters.ac}
          onChange={(ac) => set({ ac })}
        />
      ) : null}
      {sizes.length > 1 ? (
        <Choice<'all' | number>
          label="Sharing"
          options={[
            { value: 'all', label: 'Any' },
            ...sizes.map((n) => ({ value: n, label: `${n}-sharing` })),
          ]}
          value={filters.sharing}
          onChange={(sharing) => set({ sharing })}
        />
      ) : null}
      {floors.length > 1 ? (
        <Choice<'all' | number>
          label="Floor"
          options={[
            { value: 'all', label: 'Any' },
            ...floors.map((f) => ({ value: f, label: f === 0 ? 'Ground' : `Floor ${f}` })),
          ]}
          value={filters.floor}
          onChange={(floor) => set({ floor })}
        />
      ) : null}
    </>
  );
}
