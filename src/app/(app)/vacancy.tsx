import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { VacancyDay } from '@/components/vacancy-day';
import { Button } from '@/components/ui/button';
import { Card, Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { toISODate, todayISO } from '@/lib/dates';
import { useVacancy } from '@/lib/queries';
import { MANAGER_ROLES } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function VacancyScreen() {
  const { hostel, role } = useActiveHostel();
  const theme = useTheme();
  const today = todayISO();
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selected, setSelected] = useState(today);

  const first = toISODate(month);
  const last = toISODate(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const vacancy = useVacancy(hostel.id, first, last);
  const canOnboard = MANAGER_ROLES.includes(role) && selected >= today;

  // Monday-first grid: blank cells before the 1st.
  const leading = (month.getDay() + 6) % 7;
  const cells: (string | null)[] = [...Array<null>(leading).fill(null), ...(vacancy.data?.map((d) => d.day) ?? [])];
  const byDay = new Map(vacancy.data?.map((d) => [d.day, d]));

  const shiftMonth = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));

  return (
    <Screen>
      <Card>
        <View style={styles.header}>
          <Button title="‹" variant="secondary" onPress={() => shiftMonth(-1)} />
          <ThemedText type="smallBold">
            {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
          </ThemedText>
          <Button title="›" variant="secondary" onPress={() => shiftMonth(1)} />
        </View>
        <View style={styles.grid}>
          {WEEKDAYS.map((w) => (
            <View key={w} style={styles.cell}>
              <ThemedText type="small" themeColor="textSecondary">
                {w}
              </ThemedText>
            </View>
          ))}
          {cells.map((day, i) => {
            if (!day) return <View key={`blank-${i}`} style={styles.cell} />;
            const info = byDay.get(day);
            const free = info?.free_beds ?? 0;
            const isSelected = day === selected;
            return (
              <Pressable
                key={day}
                onPress={() => setSelected(day)}
                style={[
                  styles.cell,
                  styles.day,
                  { backgroundColor: isSelected ? theme.accent : theme.background },
                  day === today && !isSelected && { borderColor: theme.accent },
                ]}>
                <ThemedText type="small" style={isSelected && styles.onAccent}>
                  {Number(day.slice(8))}
                </ThemedText>
                <ThemedText
                  type="smallBold"
                  style={isSelected ? styles.onAccent : { color: free > 0 ? theme.success : theme.textSecondary }}>
                  {info?.total_beds ? free : '–'}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          Numbers are free beds on each day.
        </ThemedText>
        {vacancy.error ? <ThemedText>{vacancy.error.message}</ThemedText> : null}
      </Card>

      <VacancyDay hostelId={hostel.id} currency={hostel.currency} day={selected} canOnboard={canOnboard} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: Spacing.one },
  day: { borderRadius: 10, borderWidth: 1, borderColor: 'transparent' },
  onAccent: { color: '#ffffff' },
  flex: { flex: 1 },
});
