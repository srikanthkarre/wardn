import type { Room } from '@/lib/types';

export function floorLabel(floor: number | null): string {
  if (floor === null) return 'No floor set';
  if (floor === 0) return 'Ground floor';
  if (floor < 0) return `Basement ${-floor}`;
  return `Floor ${floor}`;
}

/** First room number for a floor by convention: G01 on the ground floor, 101 on floor 1, 1201 on floor 12. */
export function defaultFirstNumber(floor: number): string {
  return floor === 0 ? 'G01' : floor < 0 ? `B${-floor}01` : `${floor}01`;
}

/**
 * Adds `step` to the trailing digits of a room number, keeping their width:
 * 101 → 102, G09 → G10, A-099 → A-100. Numbers without trailing digits get a suffix.
 */
export function nextRoomNumber(base: string, step: number): string {
  const m = /^(.*?)(\d+)$/.exec(base.trim());
  if (!m) return `${base.trim()}${step + 1}`;
  const n = String(Number(m[2]) + step).padStart(m[2].length, '0');
  return `${m[1]}${n}`;
}

/** Suggested first number when adding to a floor that may already have rooms. */
export function suggestFirstNumber(floor: number, existing: Room[]): string {
  const onFloor = existing.filter((r) => r.floor === floor);
  if (onFloor.length === 0) return defaultFirstNumber(floor);
  const trailing = (n: string) => Number(/(\d+)$/.exec(n)?.[1] ?? -1);
  const last = onFloor.reduce((a, b) => (trailing(b.number) > trailing(a.number) ? b : a));
  return nextRoomNumber(last.number, 1);
}

export type FloorGroup = { key: string; block: string | null; floor: number | null; rooms: Room[] };

/** Rooms grouped by block, then floor (ground first, unset floors last). */
export function groupByFloor(rooms: Room[]): FloorGroup[] {
  const groups = new Map<string, FloorGroup>();
  for (const r of rooms) {
    const key = `${r.block ?? ''}|${r.floor ?? ''}`;
    const g = groups.get(key) ?? { key, block: r.block, floor: r.floor, rooms: [] };
    g.rooms.push(r);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    g.rooms.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  }
  return [...groups.values()].sort(
    (a, b) =>
      (a.block ?? '').localeCompare(b.block ?? '') ||
      (a.floor ?? Number.MAX_SAFE_INTEGER) - (b.floor ?? Number.MAX_SAFE_INTEGER),
  );
}
