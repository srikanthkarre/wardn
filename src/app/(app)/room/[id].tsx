import { useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Card, Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { formatDate } from '@/lib/dates';
import { invalidateHostelData, useBedAvailability, useBeds, useRooms } from '@/lib/queries';
import { floorLabel } from '@/lib/rooms';
import { supabase } from '@/lib/supabase';
import { BED_STATUS_LABELS, MANAGER_ROLES, type Bed, type BedStatus, type Room } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

const AC = [
  { value: 'no', label: 'Non-AC' },
  { value: 'yes', label: 'AC' },
] as const;
const STATUSES = (Object.keys(BED_STATUS_LABELS) as BedStatus[]).map((s) => ({
  value: s,
  label: BED_STATUS_LABELS[s],
}));
const MAX_BEDS = 12;

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { hostel, role } = useActiveHostel();
  const rooms = useRooms(hostel.id);
  const room = rooms.data?.find((r) => r.id === id);
  const canManage = MANAGER_ROLES.includes(role);

  return (
    <Screen>
      <Stack.Screen options={{ title: room ? `Room ${room.number}` : 'Room' }} />
      {rooms.isPending ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}
      {rooms.error ? <ThemedText>{rooms.error.message}</ThemedText> : null}
      {rooms.data && !room ? <ThemedText>This room no longer exists.</ThemedText> : null}
      {room ? (
        <>
          {/* Remount the form when the saved room changes so it shows fresh values. */}
          {canManage ? <RoomForm key={JSON.stringify(room)} room={room} currency={hostel.currency} /> : null}
          <Beds room={room} hostelId={hostel.id} canManage={canManage} />
          {canManage ? <DeleteRoom room={room} /> : null}
        </>
      ) : null}
    </Screen>
  );
}

function RoomForm({ room, currency }: { room: Room; currency: string }) {
  const queryClient = useQueryClient();
  const theme = useTheme();
  const { run, done, loading, error } = useSubmit();
  const [number, setNumber] = useState(room.number);
  const [block, setBlock] = useState(room.block ?? '');
  const [floor, setFloor] = useState(room.floor === null ? '' : String(room.floor));
  const [ac, setAc] = useState<'yes' | 'no'>(room.is_ac ? 'yes' : 'no');
  const [rent, setRent] = useState(String(room.monthly_rent));
  const [notes, setNotes] = useState(room.notes ?? '');

  const changed =
    number !== room.number ||
    block !== (room.block ?? '') ||
    floor !== (room.floor === null ? '' : String(room.floor)) ||
    (ac === 'yes') !== room.is_ac ||
    rent !== String(room.monthly_rent) ||
    notes !== (room.notes ?? '');

  const save = () =>
    run(async () => {
      if (!number.trim()) return 'Enter a room number.';
      const floorValue = floor.trim() ? Number(floor) : null;
      if (floorValue !== null && !Number.isInteger(floorValue)) return 'Floor must be a whole number.';
      const rentValue = Number(rent);
      if (!rent.trim() || !Number.isFinite(rentValue) || rentValue < 0) return 'Enter the rent as a number.';
      const { error } = await supabase
        .from('rooms')
        .update({
          number: number.trim(),
          block: block.trim() || null,
          floor: floorValue,
          is_ac: ac === 'yes',
          monthly_rent: rentValue,
          notes: notes.trim() || null,
        })
        .eq('id', room.id);
      if (error) return error.code === '23505' ? 'Another room already has this number in this block.' : error.message;
      await invalidateHostelData(queryClient);
      done();
    });

  return (
    <Card>
      <ThemedText type="smallBold">Room details</ThemedText>
      <TextField label="Room number" value={number} onChangeText={setNumber} />
      <View style={styles.pair}>
        <View style={styles.flex}>
          <TextField label="Block" value={block} onChangeText={setBlock} placeholder="None" />
        </View>
        <View style={styles.flex}>
          <TextField
            label="Floor (0 = ground)"
            value={floor}
            onChangeText={setFloor}
            keyboardType="numbers-and-punctuation"
          />
        </View>
      </View>
      <Choice label="Type" options={AC} value={ac} onChange={setAc} />
      <TextField
        label={`Rent per bed per month (${currency})`}
        value={rent}
        onChangeText={setRent}
        keyboardType="decimal-pad"
      />
      <ThemedText type="small" themeColor="textSecondary">
        New rent applies to new residents. Current residents keep the rent they joined at.
      </ThemedText>
      <TextField label="Notes" value={notes} onChangeText={setNotes} multiline />
      {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
      <Button title="Save changes" onPress={save} loading={loading} disabled={!changed} />
    </Card>
  );
}

function Beds({ room, hostelId, canManage }: { room: Room; hostelId: string; canManage: boolean }) {
  const queryClient = useQueryClient();
  const theme = useTheme();
  const allBeds = useBeds(hostelId);
  const today = useBedAvailability(hostelId);
  const { run, done, loading, error } = useSubmit();
  const [notice, setNotice] = useState<string | null>(null);

  const beds = allBeds.data?.filter((b) => b.room_id === room.id) ?? [];
  const occupancy = new Map(today.data?.map((b) => [b.bed_id, b]));

  // Every bed action: run the call, refresh, re-enable the buttons.
  const act = (call: () => PromiseLike<{ error: { message: string; code?: string } | null; data?: unknown }>, ok?: (data: unknown) => string | null) =>
    run(async () => {
      setNotice(null);
      const { data, error } = await call();
      if (error) return error.code === '23505' ? 'Another bed in this room already has that name.' : error.message;
      await invalidateHostelData(queryClient);
      setNotice(ok?.(data) ?? null);
      done();
    });

  return (
    <Card>
      <View style={styles.pair}>
        <ThemedText type="smallBold" style={styles.flex}>
          Beds · {beds.length}-sharing
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {floorLabel(room.floor)}
        </ThemedText>
      </View>
      {allBeds.error ? <ThemedText>{allBeds.error.message}</ThemedText> : null}
      {beds.map((bed) => (
        <BedRow
          key={`${bed.id}-${bed.label}-${bed.status}`}
          bed={bed}
          occupant={occupancy.get(bed.id)?.student_name ?? null}
          until={occupancy.get(bed.id)?.occupied_until ?? null}
          studentId={occupancy.get(bed.id)?.student_id ?? null}
          canManage={canManage}
          busy={loading}
          canRemove={beds.length > 1}
          onRename={(label) => act(() => supabase.from('beds').update({ label }).eq('id', bed.id))}
          onStatus={(status) => act(() => supabase.rpc('set_bed_status', { p_bed_id: bed.id, p_status: status }))}
          onRemove={() =>
            act(
              () => supabase.rpc('remove_bed', { p_bed_id: bed.id }),
              (result) =>
                result === 'retired'
                  ? `Bed ${bed.label} removed. Its past stays are kept in residents' history.`
                  : `Bed ${bed.label} removed.`,
            )
          }
        />
      ))}
      {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
      {notice ? <ThemedText type="small" style={{ color: theme.success }}>{notice}</ThemedText> : null}
      {canManage ? (
        <Button
          title={beds.length >= MAX_BEDS ? `At most ${MAX_BEDS} beds per room` : 'Add a bed'}
          variant="secondary"
          onPress={() => act(() => supabase.rpc('add_beds', { p_room_id: room.id, p_count: 1 }), () => 'Bed added.')}
          loading={loading}
          disabled={beds.length >= MAX_BEDS}
        />
      ) : null}
    </Card>
  );
}

type BedRowProps = {
  bed: Bed;
  occupant: string | null;
  until: string | null;
  studentId: string | null;
  canManage: boolean;
  busy: boolean;
  canRemove: boolean;
  onRename: (label: string) => void;
  onStatus: (status: BedStatus) => void;
  onRemove: () => void;
};

function BedRow({ bed, occupant, until, studentId, canManage, busy, canRemove, onRename, onStatus, onRemove }: BedRowProps) {
  const theme = useTheme();
  const [label, setLabel] = useState(bed.label);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const renamed = label.trim() !== '' && label.trim() !== bed.label;

  return (
    <View style={[styles.bed, { backgroundColor: theme.background }]}>
      <View style={styles.pair}>
        {canManage ? (
          <TextInput
            value={label}
            onChangeText={setLabel}
            maxLength={12}
            style={[styles.labelInput, { color: theme.text, borderColor: theme.backgroundSelected }]}
          />
        ) : (
          <ThemedText type="smallBold">Bed {bed.label}</ThemedText>
        )}
        {renamed ? <Button title="Rename" variant="secondary" onPress={() => onRename(label.trim())} disabled={busy} /> : null}
        <Pressable
          style={styles.flex}
          disabled={!studentId}
          onPress={() => studentId && router.push({ pathname: '/resident/[id]', params: { id: studentId } })}>
          <ThemedText type="small" themeColor={occupant ? 'text' : 'textSecondary'}>
            {occupant
              ? `Occupied · ${occupant}${until ? ` · until ${formatDate(until)}` : ''}`
              : bed.status === 'active'
                ? 'Free today'
                : BED_STATUS_LABELS[bed.status]}
          </ThemedText>
        </Pressable>
      </View>
      {canManage ? (
        <>
          <Choice label="Status" options={STATUSES} value={bed.status} onChange={(s) => s !== bed.status && onStatus(s)} />
          {confirmRemove ? (
            <View style={styles.pair}>
              <Button title="Keep" variant="secondary" onPress={() => setConfirmRemove(false)} style={styles.flex} />
              <Button title={`Remove bed ${bed.label}`} variant="danger" onPress={onRemove} disabled={busy} style={styles.flex} />
            </View>
          ) : canRemove ? (
            <Pressable onPress={() => setConfirmRemove(true)} disabled={busy}>
              <ThemedText type="small" style={{ color: theme.danger }}>
                Remove this bed
              </ThemedText>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function DeleteRoom({ room }: { room: Room }) {
  const queryClient = useQueryClient();
  const theme = useTheme();
  const { run, loading, error } = useSubmit();
  const [confirming, setConfirming] = useState(false);

  const remove = () =>
    run(async () => {
      const { error } = await supabase.rpc('delete_room', { p_room_id: room.id });
      if (error) return error.message;
      if (router.canGoBack()) router.back();
      else router.replace('/rooms');
      await invalidateHostelData(queryClient);
    });

  return (
    <Card>
      <ThemedText type="smallBold">Delete room</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Only rooms that have never had a resident can be deleted.
      </ThemedText>
      {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
      {confirming ? (
        <View style={styles.pair}>
          <Button title="Cancel" variant="secondary" onPress={() => setConfirming(false)} style={styles.flex} />
          <Button
            title={`Delete room ${room.number}`}
            variant="danger"
            onPress={remove}
            loading={loading}
            style={styles.flex}
          />
        </View>
      ) : (
        <Button title="Delete room…" variant="secondary" onPress={() => setConfirming(true)} />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  bed: { gap: Spacing.two, padding: Spacing.three, borderRadius: 12 },
  labelInput: {
    width: 80,
    minHeight: 36,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: Spacing.two,
    fontSize: 15,
    fontWeight: '600',
  },
});
