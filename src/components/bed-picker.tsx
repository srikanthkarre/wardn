import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { RoomFilters, useRoomFilters } from '@/components/room-filters';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useBedsOnDay, type BedOnDay } from '@/hooks/use-beds-on-day';
import { useTheme } from '@/hooks/use-theme';
import { addDays, formatDate, formatMoney } from '@/lib/dates';
import { floorLabel, groupByFloor } from '@/lib/rooms';
import { BED_STATUS_LABELS } from '@/lib/types';

type Props = {
  hostelId: string;
  currency: string;
  /** Move-in day, YYYY-MM-DD. */
  day: string;
  selectedBedId: string | null;
  onSelect: (bed: BedOnDay | null) => void;
};

/** New stays have no end date, so a bed is bookable only if nobody is in it or booked into it later. */
export const isBookable = (b: BedOnDay) => b.state === 'free' && !b.next;

/** Rooms grouped by floor; open a room to see every bed's status and pick a free one. */
export function BedPicker({ hostelId, currency, day, selectedBedId, onSelect }: Props) {
  const theme = useTheme();
  const { data, error } = useBedsOnDay(hostelId, day);
  const filters = useRoomFilters();
  const [openRoomId, setOpenRoomId] = useState<string | null>(null);

  if (error) return <ThemedText>{error.message}</ThemedText>;
  if (!data) return <ThemedText themeColor="textSecondary">Loading rooms…</ThemedText>;
  if (data.rooms.length === 0) {
    return <ThemedText type="small">No rooms yet. Add rooms from the Rooms tab first.</ThemedText>;
  }

  const selected = data.all.find((b) => b.bed.id === selectedBedId) ?? null;
  // The open room defaults to the selected bed's room.
  const openId = openRoomId ?? selected?.room.id ?? null;
  const bedsOf = (roomId: string) => data.bedsByRoom.get(roomId) ?? [];
  const visible = data.rooms.filter((r) => filters.matches(r, bedsOf(r.id).length));

  return (
    <View style={styles.wrap}>
      <RoomFilters rooms={data.rooms} bedsByRoom={data.bedsByRoom} state={filters} />
      <ThemedText type="smallBold">
        {visible.length} room{visible.length === 1 ? '' : 's'}
        {visible.length < data.rooms.length ? ` of ${data.rooms.length}` : ''}
      </ThemedText>
      <Legend />

      {visible.length === 0 ? (
        <ThemedText type="small">No rooms match. Change the filters or the move-in date.</ThemedText>
      ) : null}

      {groupByFloor(visible).map((g) => (
        <View key={g.key} style={styles.group}>
          <ThemedText type="smallBold" themeColor="textSecondary">
            {g.block ? `Block ${g.block} · ` : ''}
            {floorLabel(g.floor)}
          </ThemedText>
          {g.rooms.map((room) => {
            const beds = bedsOf(room.id);
            const open = room.id === openId;
            return (
              <View
                key={room.id}
                style={[
                  styles.room,
                  { backgroundColor: theme.background, borderColor: open ? theme.accent : theme.backgroundSelected },
                ]}>
                <Pressable onPress={() => setOpenRoomId(open ? '' : room.id)} style={styles.roomHeader}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold">Room {room.number}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {beds.length}-sharing · {room.is_ac ? 'AC' : 'Non-AC'} · {formatMoney(room.monthly_rent, currency)}
                      /bed
                    </ThemedText>
                  </View>
                  <View style={styles.dots}>
                    {beds.map((b) => (
                      <View key={b.bed.id} style={[styles.dot, { backgroundColor: dotColor(b, theme) }]} />
                    ))}
                  </View>
                  <ThemedText type="small" themeColor="textSecondary">
                    {open ? '▴' : '▾'}
                  </ThemedText>
                </Pressable>
                {open ? (
                  <View style={styles.tiles}>
                    {beds.map((b) => (
                      <BedTile
                        key={b.bed.id}
                        item={b}
                        selected={b.bed.id === selectedBedId}
                        onPress={() => onSelect(b.bed.id === selectedBedId ? null : b)}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

type Theme = ReturnType<typeof useTheme>;

const WARNING = '#E37400';

function dotColor(b: BedOnDay, theme: Theme) {
  if (b.state === 'occupied') return theme.textSecondary;
  if (b.state === 'out') return theme.backgroundSelected;
  return b.next ? WARNING : theme.success;
}

function BedTile({ item, selected, onPress }: { item: BedOnDay; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  const { bed, state, current, next } = item;
  const bookable = isBookable(item);

  let status: string;
  let detail: string | null = null;
  if (state === 'occupied' && current) {
    status = 'Occupied';
    detail = `${current.student.full_name}${current.end_date ? ` · till ${formatDate(current.end_date)}` : ''}`;
  } else if (state === 'out') {
    status = BED_STATUS_LABELS[bed.status];
  } else if (next) {
    status = `Free till ${formatDate(addDays(next.start_date, -1))}`;
    detail = `Booked by ${next.student.full_name}`;
  } else {
    status = selected ? 'Selected' : 'Free';
  }

  const color = selected ? '#ffffff' : bookable ? theme.success : state === 'free' ? WARNING : theme.textSecondary;
  return (
    <Pressable
      onPress={onPress}
      disabled={!bookable}
      accessibilityState={{ disabled: !bookable, selected }}
      style={({ pressed }) => [
        styles.tile,
        {
          backgroundColor: selected ? theme.accent : state === 'occupied' ? theme.backgroundSelected : theme.backgroundElement,
          borderColor: selected ? theme.accent : bookable ? theme.success : 'transparent',
          borderStyle: state === 'out' ? 'dashed' : 'solid',
        },
        pressed && styles.pressed,
      ]}>
      <ThemedText type="subtitle" style={[styles.tileLabel, selected && styles.onAccent]}>
        Bed {bed.label}
      </ThemedText>
      <ThemedText type="smallBold" style={{ color }}>
        {status}
      </ThemedText>
      {detail ? (
        <ThemedText type="small" themeColor="textSecondary" style={selected && styles.onAccent} numberOfLines={2}>
          {detail}
        </ThemedText>
      ) : null}
    </Pressable>
  );
}

function Legend() {
  const theme = useTheme();
  const items = [
    { color: theme.success, label: 'Free' },
    { color: WARNING, label: 'Free for a while (booked later)' },
    { color: theme.textSecondary, label: 'Occupied' },
    { color: theme.backgroundSelected, label: 'Out of use' },
  ];
  return (
    <View style={styles.legend}>
      {items.map((i) => (
        <View key={i.label} style={styles.legendItem}>
          <View style={[styles.dot, { backgroundColor: i.color }]} />
          <ThemedText type="small" themeColor="textSecondary">
            {i.label}
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.three },
  group: { gap: Spacing.two },
  flex: { flex: 1 },
  room: { borderWidth: 1, borderRadius: 12, padding: Spacing.three, gap: Spacing.three },
  roomHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  dots: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, maxWidth: 70 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  tile: { width: 132, minHeight: 92, borderRadius: 12, borderWidth: 2, padding: Spacing.two, gap: 2 },
  tileLabel: { fontSize: 18, lineHeight: 24 },
  onAccent: { color: '#ffffff' },
  pressed: { opacity: 0.75 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.three },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one },
});
