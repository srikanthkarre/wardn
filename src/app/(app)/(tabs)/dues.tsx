import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Card, Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatDate, formatMoney, toISODate, todayISO } from '@/lib/dates';
import { useBalances, useBedAvailability, useFinanceSummary, useStudents } from '@/lib/queries';
import { FINANCE_ROLES } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

const FILTERS = [
  { value: 'due', label: 'Has dues' },
  { value: 'ahead', label: 'Paid ahead' },
  { value: 'all', label: 'Everyone' },
] as const;
type Filter = (typeof FILTERS)[number]['value'];

export default function DuesScreen() {
  const { hostel, role } = useActiveHostel();
  if (!FINANCE_ROLES.includes(role)) {
    return (
      <Screen title="Dues" tabInset>
        <Card>
          <ThemedText type="small" themeColor="textSecondary">
            Only owners, managers and accountants can see dues and payments.
          </ThemedText>
        </Card>
      </Screen>
    );
  }
  return <Dues hostelId={hostel.id} currency={hostel.currency} />;
}

function Dues({ hostelId, currency }: { hostelId: string; currency: string }) {
  const theme = useTheme();
  const today = todayISO();
  const [month, setMonth] = useState(() => today.slice(0, 8) + '01');
  const [filter, setFilter] = useState<Filter>('due');
  const [search, setSearch] = useState('');

  const summary = useFinanceSummary(hostelId, month);
  const balances = useBalances(hostelId);
  const students = useStudents(hostelId);
  const beds = useBedAvailability(hostelId);
  const money = (n: number) => formatMoney(n, currency);

  const name = new Map(students.data?.map((s) => [s.id, s]));
  const bedOf = new Map(
    beds.data?.filter((b) => b.student_id).map((b) => [b.student_id!, `${b.block ? `${b.block}-` : ''}${b.room_number} · Bed ${b.bed_label}`]),
  );
  const q = search.trim().toLowerCase();
  const rows = (balances.data ?? [])
    .filter((b) => (filter === 'due' ? b.balance > 0 : filter === 'ahead' ? b.balance < 0 : true))
    .filter((b) => {
      const s = name.get(b.student_id);
      return !q || s?.full_name.toLowerCase().includes(q) || s?.phone?.includes(q);
    })
    .sort((a, b) => b.balance - a.balance);
  const shiftMonth = (delta: number) => {
    const d = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta, 1);
    setMonth(toISODate(d));
  };
  const monthLabel = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleDateString(
    undefined,
    { month: 'long', year: 'numeric' },
  );
  const s = summary.data;

  return (
    <Screen title="Dues" subtitle="Rent is due on the 1st of every month" tabInset>
      <Card>
        <View style={styles.monthRow}>
          <Button title="‹" variant="secondary" onPress={() => shiftMonth(-1)} />
          <ThemedText type="smallBold">{monthLabel}</ThemedText>
          <Button title="›" variant="secondary" onPress={() => shiftMonth(1)} disabled={month >= today.slice(0, 8) + '01'} />
        </View>
        {summary.error ? <ThemedText>{summary.error.message}</ThemedText> : null}
        <View style={styles.stats}>
          <Stat label="Billed this month" value={s ? money(s.billed) : '…'} />
          <Stat label="Collected this month" value={s ? money(s.collected) : '…'} color={theme.success} />
          <Stat label="Outstanding now" value={s ? money(s.outstanding) : '…'} color={s?.outstanding ? theme.danger : undefined} />
          <Stat label="Advances held" value={s ? money(s.advance_held) : '…'} />
        </View>
        {s?.refunded ? (
          <ThemedText type="small" themeColor="textSecondary">
            Advances refunded this month: {money(s.refunded)}
          </ThemedText>
        ) : null}
      </Card>

      <Choice label="Show" options={FILTERS} value={filter} onChange={setFilter} />
      <TextField label="Search" value={search} onChangeText={setSearch} placeholder="Name or phone" />

      {balances.isPending ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}
      {balances.error ? <ThemedText>{balances.error.message}</ThemedText> : null}
      {balances.data && rows.length === 0 ? (
        <Card>
          <ThemedText type="small" themeColor="textSecondary">
            {filter === 'due' && !q ? 'Nobody owes anything. 🎉' : 'Nobody matches.'}
          </ThemedText>
        </Card>
      ) : null}

      {rows.map((b) => {
        const student = name.get(b.student_id);
        const overdueSince = b.balance > 0 ? b.oldest_unpaid_due : null;
        return (
          <Pressable
            key={b.student_id}
            onPress={() => router.push({ pathname: '/resident/[id]', params: { id: b.student_id } })}
            style={({ pressed }) => pressed && styles.pressed}>
            <Card>
              <View style={styles.row}>
                <View style={styles.flex}>
                  <ThemedText type="smallBold">{student?.full_name ?? 'Resident'}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {[bedOf.get(b.student_id) ?? 'No bed today', student?.phone].filter(Boolean).join(' · ')}
                  </ThemedText>
                  {overdueSince ? (
                    <ThemedText type="small" style={{ color: theme.danger }}>
                      Unpaid since {formatDate(overdueSince)}
                    </ThemedText>
                  ) : null}
                </View>
                <View style={styles.amount}>
                  <ThemedText type="smallBold" style={{ color: b.balance > 0 ? theme.danger : theme.success }}>
                    {b.balance > 0 ? money(b.balance) : b.balance < 0 ? `+${money(-b.balance)}` : 'Paid'}
                  </ThemedText>
                  {b.balance > 0 ? (
                    <Button
                      title="Record"
                      variant="secondary"
                      onPress={() => router.push({ pathname: '/payment-new', params: { studentId: b.student_id } })}
                    />
                  ) : null}
                </View>
              </View>
            </Card>
          </Pressable>
        );
      })}
    </Screen>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.stat}>
      <ThemedText type="smallBold" style={[styles.statValue, color ? { color } : null]}>
        {value}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.three },
  stat: { flexGrow: 1, flexBasis: 140 },
  statValue: { fontSize: 20, lineHeight: 28 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  amount: { alignItems: 'flex-end', gap: Spacing.one },
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
});
