import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Card, Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useBedsOnDay } from '@/hooks/use-beds-on-day';
import { useTheme } from '@/hooks/use-theme';
import { formatDate, formatDayLong, parseISODate, todayISO } from '@/lib/dates';
import { floorLabel } from '@/lib/rooms';
import type { BedStay } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

/** Who moves in, and whose last night it is, on one day. */
export default function MovementsScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day && parseISODate(params.day) ? params.day : todayISO();
  const { hostel } = useActiveHostel();
  const { data, error } = useBedsOnDay(hostel.id, day);

  const placeOf = (stay: BedStay) => {
    const b = data?.all.find((x) => x.bed.id === stay.bed_id);
    if (!b) return 'Bed no longer listed';
    return `${b.room.block ? `Block ${b.room.block} · ` : ''}${floorLabel(b.room.floor)} · Room ${b.room.number} · Bed ${b.bed.label}`;
  };

  const movingIn = data?.stays.filter((s) => s.start_date === day) ?? [];
  const movingOut = data?.stays.filter((s) => s.end_date === day) ?? [];

  return (
    <Screen>
      <Stack.Screen options={{ title: formatDayLong(day) }} />
      {error ? <ThemedText>{error.message}</ThemedText> : null}
      {!data && !error ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}
      {data ? (
        <>
          <Section
            title={`Moving in (${movingIn.length})`}
            empty="Nobody moves in on this day."
            stays={movingIn}
            detail={(s) => `${placeOf(s)}${s.end_date ? ` · until ${formatDate(s.end_date)}` : ''}`}
          />
          <Section
            title={`Moving out (${movingOut.length})`}
            empty="Nobody's stay ends on this day."
            note="Their last night is tonight; the bed is free from tomorrow."
            stays={movingOut}
            detail={(s) => `${placeOf(s)} · since ${formatDate(s.start_date)}`}
          />
        </>
      ) : null}
    </Screen>
  );
}

type SectionProps = {
  title: string;
  empty: string;
  note?: string;
  stays: BedStay[];
  detail: (s: BedStay) => string;
};

function Section({ title, empty, note, stays, detail }: SectionProps) {
  const theme = useTheme();
  return (
    <Card>
      <ThemedText type="smallBold">{title}</ThemedText>
      {note && stays.length ? (
        <ThemedText type="small" themeColor="textSecondary">
          {note}
        </ThemedText>
      ) : null}
      {stays.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          {empty}
        </ThemedText>
      ) : null}
      {stays.map((s) => (
        <Pressable
          key={s.id}
          onPress={() => router.push({ pathname: '/resident/[id]', params: { id: s.student_id } })}
          style={({ pressed }) => [styles.row, { backgroundColor: theme.background }, pressed && styles.pressed]}>
          <View style={styles.flex}>
            <ThemedText type="smallBold">{s.student.full_name}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {detail(s)}
            </ThemedText>
          </View>
          <ThemedText type="small" style={{ color: theme.accent }}>
            Open ›
          </ThemedText>
        </Pressable>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three, borderRadius: 12 },
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
});
