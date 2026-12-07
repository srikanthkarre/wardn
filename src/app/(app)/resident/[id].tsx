import { useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AccountCard } from '@/components/account-card';
import { IdProofsCard } from '@/components/id-proofs-card';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card, Screen } from '@/components/ui/screen';
import { DateField } from '@/components/ui/date-field';
import { Spacing } from '@/constants/theme';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { formatDate, todayISO } from '@/lib/dates';
import { invalidateHostelData, useStudent } from '@/lib/queries';
import { supabase } from '@/lib/supabase';
import {
  FINANCE_ROLES,
  MANAGER_ROLES,
  RESIDENT_STATE_LABELS,
  residentState,
  STAFF_ROLES,
  type StudentDetail,
} from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

export default function ResidentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { hostel, role } = useActiveHostel();
  const student = useStudent(id);
  const s = student.data;
  const today = todayISO();
  const state = s ? residentState(s.allocations, today) : null;
  // Still has a bed today or later without a check-out date before that.
  const canCheckOut = !!s?.allocations.some((a) => a.end_date === null || a.end_date >= today);

  return (
    <Screen>
      <Stack.Screen options={{ title: s?.full_name ?? 'Resident' }} />
      {student.isPending ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}
      {student.error ? <ThemedText>{student.error.message}</ThemedText> : null}
      {s ? (
        <>
          <Card>
            <ThemedText type="subtitle">{s.full_name}</ThemedText>
            <ThemedText themeColor="textSecondary">{state && RESIDENT_STATE_LABELS[state]}</ThemedText>
            <Row label="Phone" value={s.phone} />
            <Row label="Email" value={s.email} />
            <Row label="Gender" value={s.gender} />
            <Row label="Date of birth" value={s.date_of_birth && `${formatDate(s.date_of_birth)} (age ${ageOn(s.date_of_birth, today)})`} />
            <Row label="College / company" value={s.institution} />
            <Row label="Course / role" value={s.course_or_role} />
            <Row label={s.id_proof_type ?? 'ID proof'} value={s.id_proof_number} />
            <Row label="Address" value={s.permanent_address} />
          </Card>
          <Card>
            <ThemedText type="smallBold">Guardian & emergency</ThemedText>
            <Row
              label="Guardian"
              value={[s.guardian_name, s.guardian_relation && `(${s.guardian_relation})`].filter(Boolean).join(' ')}
            />
            <Row label="Guardian phone" value={s.guardian_phone} />
            <Row label="Emergency contact" value={s.emergency_contact} />
          </Card>
          {STAFF_ROLES.includes(role) ? (
            <IdProofsCard studentId={s.id} orgId={hostel.org_id} canEdit={MANAGER_ROLES.includes(role)} />
          ) : null}
          <Card>
            <ThemedText type="smallBold">Stays</ThemedText>
            {s.allocations.length === 0 ? (
              <ThemedText type="small" themeColor="textSecondary">
                No bed assigned.
              </ThemedText>
            ) : null}
            {s.allocations.map((a) => (
              <View key={a.id} style={styles.stay}>
                <ThemedText type="small">
                  {a.bed.room.block ? `${a.bed.room.block}-` : ''}
                  {a.bed.room.number} · Bed {a.bed.label}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {formatDate(a.start_date)} → {a.end_date ? formatDate(a.end_date) : 'ongoing'} · {hostel.currency}{' '}
                  {a.monthly_rent}/month · deposit {a.deposit}
                </ThemedText>
              </View>
            ))}
          </Card>
          {FINANCE_ROLES.includes(role) ? (
            <AccountCard
              hostelId={hostel.id}
              studentId={s.id}
              currency={hostel.currency}
              canVoid={MANAGER_ROLES.includes(role)}
            />
          ) : null}
          {MANAGER_ROLES.includes(role) && canCheckOut ? <CheckOut student={s} /> : null}
        </>
      ) : null}
    </Screen>
  );
}

/** Whole years between a YYYY-MM-DD birth date and `today`. */
function ageOn(dob: string, today: string) {
  const years = Number(today.slice(0, 4)) - Number(dob.slice(0, 4));
  return today.slice(5) >= dob.slice(5) ? years : years - 1;
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={styles.row}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.label}>
        {label}
      </ThemedText>
      <ThemedText type="small" style={styles.value}>
        {value}
      </ThemedText>
    </View>
  );
}

function CheckOut({ student }: { student: StudentDetail }) {
  const queryClient = useQueryClient();
  const theme = useTheme();
  const { run, done, loading, error } = useSubmit();
  const [endDate, setEndDate] = useState<string | null>(todayISO());
  const [confirming, setConfirming] = useState(false);

  const checkOut = () =>
    run(async () => {
      if (!endDate) return 'Enter the last night in the bed.';
      const { error } = await supabase.rpc('checkout_resident', { p_student_id: student.id, p_end_date: endDate });
      if (error) return error.message;
      await invalidateHostelData(queryClient);
      done();
    });

  return (
    <Card>
      <ThemedText type="smallBold">Check out</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        The bed becomes free from the day after the last night. Rent for the last month is charged only up to
        that night; settle any dues and refund the advance from Account above.
      </ThemedText>
      <DateField label="Last night in the bed" initial={endDate} onChange={setEndDate} />
      {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
      {confirming ? (
        <View style={styles.actions}>
          <Button title="Cancel" variant="secondary" onPress={() => setConfirming(false)} style={styles.flex} />
          <Button
            title={`Check out ${student.full_name.split(' ')[0]}`}
            variant="danger"
            onPress={checkOut}
            loading={loading}
            style={styles.flex}
          />
        </View>
      ) : (
        <Button title="Check out…" variant="secondary" onPress={() => setConfirming(true)} />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.three },
  label: { width: 130 },
  value: { flex: 1 },
  stay: { gap: Spacing.half },
  actions: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
});
