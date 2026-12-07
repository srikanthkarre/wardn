import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card, Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { formatMoney, todayISO } from '@/lib/dates';
import { useBedAvailability, useFinanceSummary, useStudents } from '@/lib/queries';
import { FINANCE_ROLES, residentState, ROLE_LABELS, STAFF_ROLES } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

export default function DashboardScreen() {
  const { hostel, role } = useActiveHostel();
  const isStaff = STAFF_ROLES.includes(role);
  const beds = useBedAvailability(hostel.id);
  const students = useStudents(hostel.id);

  const totalBeds = beds.data?.length ?? 0;
  const freeBeds = beds.data?.filter((b) => b.is_free).length ?? 0;
  const occupancy = totalBeds ? Math.round(((totalBeds - freeBeds) / totalBeds) * 100) : 0;
  const today = todayISO();
  const activeResidents = students.data?.filter((s) => residentState(s.allocations, today) === 'living').length ?? 0;

  return (
    <Screen title={hostel.name} subtitle={`${ROLE_LABELS[role]}${hostel.city ? ` · ${hostel.city}` : ''}`} tabInset>
      {isStaff ? (
        <View style={styles.grid}>
          <Stat label="Beds" value={totalBeds} />
          <Stat label="Free today" value={freeBeds} />
          <Stat label="Occupancy" value={`${occupancy}%`} />
          <Stat label="Residents" value={activeResidents} />
        </View>
      ) : null}
      {isStaff ? (
        <Button title="Vacancies" variant="secondary" onPress={() => router.push('/vacancy')} />
      ) : null}
      {FINANCE_ROLES.includes(role) ? <MoneyStats hostelId={hostel.id} currency={hostel.currency} /> : null}
    </Screen>
  );
}

function MoneyStats({ hostelId, currency }: { hostelId: string; currency: string }) {
  const summary = useFinanceSummary(hostelId, todayISO());
  const s = summary.data;
  const money = (n: number | undefined) => (n === undefined ? '…' : formatMoney(n, currency));
  return (
    <>
      <View style={styles.grid}>
        <Stat label="Collected this month" value={money(s?.collected)} />
        <Stat label="Outstanding" value={money(s?.outstanding)} />
      </View>
      <Button title="Dues & payments" variant="secondary" onPress={() => router.push('/dues')} />
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={styles.stat}>
      <Card>
        <ThemedText type="small" themeColor="textSecondary">
          {label}
        </ThemedText>
        <ThemedText type="subtitle">{value}</ThemedText>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.three },
  stat: { flexGrow: 1, flexBasis: 140 },
});
