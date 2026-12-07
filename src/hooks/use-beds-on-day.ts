import { useBeds, useRooms, useStaysFrom } from '@/lib/queries';
import type { Bed, BedStay, Room } from '@/lib/types';

export type BedState = 'free' | 'occupied' | 'out';

export type BedOnDay = {
  bed: Bed;
  room: Room;
  state: BedState;
  /** The stay covering the day, if any. */
  current: BedStay | null;
  /** The next stay starting after the day, if any. A free bed is only free until then. */
  next: BedStay | null;
};

/** Rooms, beds and who is in each bed on `day` (YYYY-MM-DD). `data` is null while loading. */
export function useBedsOnDay(hostelId: string, day: string) {
  const rooms = useRooms(hostelId);
  const beds = useBeds(hostelId);
  const stays = useStaysFrom(hostelId, day);
  const error = rooms.error ?? beds.error ?? stays.error;

  if (!rooms.data || !beds.data || !stays.data) return { data: null, error };

  const roomById = new Map(rooms.data.map((r) => [r.id, r]));
  const staysByBed = new Map<string, BedStay[]>();
  for (const s of stays.data) staysByBed.set(s.bed_id, [...(staysByBed.get(s.bed_id) ?? []), s]);

  const bedsByRoom = new Map<string, BedOnDay[]>();
  for (const bed of beds.data) {
    const room = roomById.get(bed.room_id);
    if (!room) continue;
    const list = staysByBed.get(bed.id) ?? [];
    const current = list.find((s) => s.start_date <= day && (s.end_date === null || s.end_date >= day)) ?? null;
    const next = list.find((s) => s.start_date > day) ?? null;
    const state: BedState = current ? 'occupied' : bed.status === 'active' ? 'free' : 'out';
    bedsByRoom.set(room.id, [...(bedsByRoom.get(room.id) ?? []), { bed, room, state, current, next }]);
  }
  for (const list of bedsByRoom.values()) {
    list.sort((a, b) => a.bed.label.localeCompare(b.bed.label, undefined, { numeric: true }));
  }

  return {
    data: { rooms: rooms.data, bedsByRoom, all: [...bedsByRoom.values()].flat(), stays: stays.data },
    error,
  };
}
