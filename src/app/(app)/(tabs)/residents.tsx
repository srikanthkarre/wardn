import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Card, Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { todayISO } from '@/lib/dates';
import { useStudents } from '@/lib/queries';
import { MANAGER_ROLES, RESIDENT_STATE_LABELS, residentState, type ResidentState } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

const FILTERS = [
  { value: 'current', label: 'Current' },
  { value: 'left', label: 'Moved out' },
  { value: 'all', label: 'All' },
] as const;

type Filter = (typeof FILTERS)[number]['value'];

export default function ResidentsScreen() {
  const { hostel, role } = useActiveHostel();
  const students = useStudents(hostel.id);
  const canManage = MANAGER_ROLES.includes(role);
  const [filter, setFilter] = useState<Filter>('current');
  const [search, setSearch] = useState('');

  const today = todayISO();
  const q = search.trim().toLowerCase();
  const rows = (students.data ?? [])
    .map((s) => ({ ...s, state: residentState(s.allocations, today) }))
    .filter((s) => matches(filter, s.state))
    .filter((s) => !q || s.full_name.toLowerCase().includes(q) || s.phone?.includes(q));

  return (
    <Screen title="Residents" tabInset>
      {canManage ? <Button title="Add resident" onPress={() => router.push('/resident-new')} /> : null}
      <Choice label="Show" options={FILTERS} value={filter} onChange={setFilter} />
      <TextField label="Search" value={search} onChangeText={setSearch} placeholder="Name or phone" />
      {students.isPending ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}
      {students.error ? <ThemedText>{students.error.message}</ThemedText> : null}
      {students.data && rows.length === 0 ? (
        <Card>
          <ThemedText type="smallBold">No residents here</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {students.data.length === 0 && canManage
              ? 'Add a resident, or tap a free bed on the Rooms tab.'
              : 'Try another filter or search.'}
          </ThemedText>
        </Card>
      ) : null}
      {rows.map((s) => (
        <Pressable
          key={s.id}
          onPress={() => router.push({ pathname: '/resident/[id]', params: { id: s.id } })}
          style={({ pressed }) => pressed && styles.pressed}>
          <Card>
            <ThemedText type="smallBold">{s.full_name}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {[RESIDENT_STATE_LABELS[s.state], s.institution, s.phone].filter(Boolean).join(' · ')}
            </ThemedText>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

function matches(filter: Filter, state: ResidentState) {
  if (filter === 'all') return true;
  if (filter === 'left') return state === 'left';
  return state !== 'left';
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
});
