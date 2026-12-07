import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { RoomFilters, useRoomFilters } from '@/components/room-filters';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Card } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useBedsOnDay, type BedOnDay, type BedState } from '@/hooks/use-beds-on-day';
import { useTheme } from '@/hooks/use-theme';
import { addDays, formatDate, formatDayLong, formatMoney } from '@/lib/dates';
import { floorLabel, groupByFloor } from '@/lib/rooms';
import { BED_STATUS_LABELS } from '@/lib/types';

type Props = { hostelId: string; currency: string; day: string; canOnboard: boolean };

/** Everything about beds on one day: who is where, what is free and for how long. */
export function VacancyDay({ hostelId, currency, day, canOnboard }: Props) {
  const theme = useTheme();
  const { data, error } = useBedsOnDay(hostelId, day);
  const filters = useRoomFilters();
  const [show, setShow] = useState<'free' | 'all'>('free');

  if (error) {
    return (
      <Card>
        <ThemedText>{error.message}</ThemedText>
      </Card>
    );
  }
  if (!data) {
    return (
      <Card>
        <ThemedText themeColor="textSecondary">Loading {formatDayLong(day)}…</ThemedText>
      </Card>
    );
  }

  const { all, bedsByRoom } = data;
  const count = (state: BedState) => all.filter((b) => b.state === state).length;
  const movingIn = data.stays.filter((s) => s.start_date === day).length;
  const movingOut = data.stays.filter((s) => s.end_date === day).length;

  const visibleRooms = data.rooms.filter((r) => filters.matches(r, bedsByRoom.get(r.id)?.length ?? 0));
  const groups = groupByFloor(visibleRooms)
    .map((g) => ({
      ...g,
      rooms: g.rooms
        .map((room) => ({ room, beds: (bedsByRoom.get(room.id) ?? []).filter((b) => show === 'all' || b.state === 'free') }))
        .filter((r) => r.beds.length > 0),
    }))
    .filter((g) => g.rooms.length > 0);
  const shownFree = groups.flatMap((g) => g.rooms.flatMap((r) => r.beds)).filter((b) => b.state === 'free').length;

  return (
    <>
      <Card>
        <ThemedText type="smallBold">{formatDayLong(day)}</ThemedText>
        <View style={styles.stats}>
          <Stat label="Free" value={count('free')} color={theme.success} />
          <Stat label="Occupied" value={count('occupied')} />
          <Stat label="Out of use" value={count('out')} />
          <Stat label="Total beds" value={all.length} />
        </View>
        <Button
          title={`Moving in (${movingIn}) · Moving out (${movingOut})`}
          variant="secondary"
          onPress={() => router.push({ pathname: '/movements', params: { day } })}
        />
      </Card>

      <Card>
        <Choice
          label="Show"
          options={[
            { value: 'free', label: 'Free beds' },
            { value: 'all', label: 'All beds' },
          ]}
          value={show}
          onChange={setShow}
        />
        <RoomFilters rooms={data.rooms} bedsByRoom={bedsByRoom} state={filters} />
        <ThemedText type="small" themeColor="textSecondary">
          {shownFree} free bed{shownFree === 1 ? '' : 's'} match.
        </ThemedText>
      </Card>

      {groups.length === 0 ? (
        <Card>
          <ThemedText type="small" themeColor="textSecondary">
            {all.length === 0 ? 'No rooms yet. Add rooms from the Rooms tab.' : 'No beds match these filters.'}
          </ThemedText>
        </Card>
      ) : null}

      {groups.map((g) => (
        <View key={g.key} style={styles.group}>
          <ThemedText type="smallBold" themeColor="textSecondary">
            {g.block ? `Block ${g.block} · ` : ''}
            {floorLabel(g.floor)}
          </ThemedText>
          {g.rooms.map(({ room, beds: roomBeds }) => {
            const allInRoom = bedsByRoom.get(room.id) ?? [];
            const freeInRoom = allInRoom.filter((b) => b.state === 'free').length;
            return (
              <Card key={room.id}>
                <Pressable
                  onPress={() => router.push({ pathname: '/room/[id]', params: { id: room.id } })}
                  style={({ pressed }) => pressed && styles.pressed}>
                  <View style={styles.row}>
                    <ThemedText type="smallBold" style={styles.flex}>
                      Room {room.number}
                    </ThemedText>
                    <ThemedText type="small" style={{ color: freeInRoom ? theme.success : theme.textSecondary }}>
                      {freeInRoom} of {allInRoom.length} free
                    </ThemedText>
                  </View>
                  <ThemedText type="small" themeColor="textSecondary">
                    {allInRoom.length}-sharing · {room.is_ac ? 'AC' : 'Non-AC'} ·{' '}
                    {formatMoney(room.monthly_rent, currency)}/bed per month
                  </ThemedText>
                </Pressable>
                {roomBeds.map((b) => (
                  <BedLine key={b.bed.id} item={b} day={day} canOnboard={canOnboard} />
                ))}
              </Card>
            );
          })}
        </View>
      ))}
    </>
  );
}

function BedLine({ item, day, canOnboard }: { item: BedOnDay; day: string; canOnboard: boolean }) {
  const theme = useTheme();
  const { bed, state, current, next } = item;

  let title: string;
  let detail: string;
  if (state === 'occupied' && current) {
    title = `Occupied · ${current.student.full_name}`;
    detail = current.end_date ? `Staying until ${formatDate(current.end_date)}` : 'No end date';
    if (next) detail += ` · then ${next.student.full_name} from ${formatDate(next.start_date)}`;
  } else if (state === 'free') {
    title = 'Free';
    if (next) {
      const until = addDays(next.start_date, -1);
      const nights = Math.round(
        (Date.parse(`${next.start_date}T00:00:00`) - Date.parse(`${day}T00:00:00`)) / 86_400_000,
      );
      detail = `Free until ${formatDate(until)} (${nights} night${nights === 1 ? '' : 's'}) · ${next.student.full_name} booked`;
    } else {
      detail = 'No upcoming booking';
    }
  } else {
    title = BED_STATUS_LABELS[bed.status];
    detail = 'Not available for new residents';
  }

  const openResident = current
    ? () => router.push({ pathname: '/resident/[id]', params: { id: current.student_id } })
    : undefined;

  return (
    <View style={[styles.bed, { backgroundColor: theme.background }]}>
      <ThemedText type="smallBold" style={styles.bedLabel}>
        Bed {bed.label}
      </ThemedText>
      <Pressable style={styles.flex} disabled={!openResident} onPress={openResident}>
        <ThemedText
          type="small"
          style={{ color: state === 'free' ? theme.success : state === 'out' ? theme.textSecondary : theme.text }}>
          {title}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {detail}
        </ThemedText>
      </Pressable>
      {state === 'free' && canOnboard ? (
        <Button
          title="Add resident"
          variant="secondary"
          onPress={() => router.push({ pathname: '/resident-new', params: { bedId: bed.id, startDate: day } })}
        />
      ) : null}
    </View>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <View style={styles.stat}>
      <ThemedText type="subtitle" style={color ? { color } : undefined}>
        {value}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.three },
  stat: { flexGrow: 1, flexBasis: 70 },
  group: { gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  bed: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, padding: Spacing.three, borderRadius: 12 },
  bedLabel: { minWidth: 52 },
});
