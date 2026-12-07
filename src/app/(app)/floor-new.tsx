import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Card, Screen } from '@/components/ui/screen';
import { Stepper } from '@/components/ui/stepper';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { invalidateHostelData, useRooms } from '@/lib/queries';
import { floorLabel, nextRoomNumber, suggestFirstNumber } from '@/lib/rooms';
import { supabase } from '@/lib/supabase';
import { useActiveHostel } from '@/providers/hostel-provider';

const AC = [
  { value: 'no', label: 'Non-AC' },
  { value: 'yes', label: 'AC' },
] as const;
const MAX_ROOMS = 100;

/** Per-room changes on top of the floor defaults, keyed by position. */
type Override = { number?: string; sharing?: number; isAc?: boolean; rent?: string; removed?: boolean };

export default function NewFloorScreen() {
  const params = useLocalSearchParams<{ floor?: string; block?: string }>();
  const { hostel } = useActiveHostel();
  const rooms = useRooms(hostel.id);
  const queryClient = useQueryClient();
  const theme = useTheme();
  const { run, loading, error } = useSubmit();

  const [block, setBlock] = useState(params.block ?? '');
  const [floorText, setFloorText] = useState(params.floor ?? '1');
  const [countText, setCountText] = useState('6');
  // null = use the suggested first number for this floor
  const [firstNumber, setFirstNumber] = useState<string | null>(null);
  const [sharing, setSharing] = useState(2);
  const [ac, setAc] = useState<'yes' | 'no'>('no');
  const [rent, setRent] = useState('');
  const [overrides, setOverrides] = useState<Record<number, Override>>({});

  const floor = /^-?\d+$/.test(floorText.trim()) ? Number(floorText) : null;
  const count = Math.min(Math.max(Number.parseInt(countText, 10) || 0, 0), MAX_ROOMS);
  const blockValue = block.trim() || null;
  const sameBlock = (rooms.data ?? []).filter((r) => r.block === blockValue);
  const first = firstNumber ?? (floor !== null ? suggestFirstNumber(floor, sameBlock) : '');

  const rows = Array.from({ length: count }, (_, i) => {
    const o = overrides[i] ?? {};
    return {
      i,
      number: o.number ?? nextRoomNumber(first, i),
      sharing: o.sharing ?? sharing,
      isAc: o.isAc ?? ac === 'yes',
      rent: o.rent ?? rent,
      removed: !!o.removed,
    };
  });
  const kept = rows.filter((r) => !r.removed);
  const totalBeds = kept.reduce((sum, r) => sum + r.sharing, 0);

  const change = (i: number, patch: Override) => setOverrides({ ...overrides, [i]: { ...overrides[i], ...patch } });

  const save = () =>
    run(async () => {
      if (floor === null) return 'Enter the floor as a whole number (0 for ground).';
      if (kept.length === 0) return 'Add at least one room.';
      if (kept.some((r) => !r.number.trim())) return 'Every room needs a number.';
      const bad = kept.find((r) => r.rent.trim() === '' || !Number.isFinite(Number(r.rent)) || Number(r.rent) < 0);
      if (bad) return `Enter the rent for room ${bad.number}.`;

      const { error } = await supabase.rpc('create_rooms', {
        p_hostel_id: hostel.id,
        p_rooms: kept.map((r) => ({
          number: r.number.trim(),
          sharing: r.sharing,
          monthly_rent: Number(r.rent),
          block: blockValue,
          floor,
          is_ac: r.isAc,
        })),
      });
      if (error) return error.message;
      await invalidateHostelData(queryClient);
      if (router.canGoBack()) router.back();
      else router.replace('/rooms');
    });

  return (
    <Screen>
      <Card>
        <ThemedText type="smallBold">Floor</ThemedText>
        <View style={styles.pair}>
          <View style={styles.flex}>
            <TextField
              label="Floor (0 = ground)"
              value={floorText}
              onChangeText={setFloorText}
              keyboardType="numbers-and-punctuation"
              error={floorText && floor === null ? 'Whole number' : null}
            />
          </View>
          <View style={styles.flex}>
            <TextField label="Block (optional)" value={block} onChangeText={setBlock} placeholder="e.g. A" />
          </View>
        </View>
        <View style={styles.pair}>
          <View style={styles.flex}>
            <TextField
              label={`Rooms on this floor (max ${MAX_ROOMS})`}
              value={countText}
              onChangeText={setCountText}
              keyboardType="number-pad"
            />
          </View>
          <View style={styles.flex}>
            <TextField label="First room number" value={first} onChangeText={setFirstNumber} autoCapitalize="characters" />
          </View>
        </View>
        {floor !== null && sameBlock.some((r) => r.floor === floor) ? (
          <ThemedText type="small" themeColor="textSecondary">
            {floorLabel(floor)} already has rooms; numbering continues after them.
          </ThemedText>
        ) : null}
      </Card>

      <Card>
        <ThemedText type="smallBold">Default room type</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Applies to every room below unless you change that room.
        </ThemedText>
        <Stepper
          label="Beds per room"
          value={sharing}
          onChange={setSharing}
          format={(n) => `${n} bed${n === 1 ? '' : 's'} (${n}-sharing)`}
        />
        <Choice label="Type" options={AC} value={ac} onChange={setAc} />
        <TextField
          label={`Rent per bed per month (${hostel.currency})`}
          value={rent}
          onChangeText={setRent}
          keyboardType="decimal-pad"
          placeholder="e.g. 6500"
        />
      </Card>

      <Card>
        <View style={styles.pair}>
          <ThemedText type="smallBold" style={styles.flex}>
            Rooms
          </ThemedText>
          {Object.keys(overrides).length ? (
            <Pressable onPress={() => setOverrides({})}>
              <ThemedText type="small" style={{ color: theme.accent }}>
                Reset changes
              </ThemedText>
            </Pressable>
          ) : null}
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          Tap a value to change one room, for a floor with mixed room types.
        </ThemedText>
        {rows.map((r) => (
          <View
            key={r.i}
            style={[styles.row, { backgroundColor: theme.background }, r.removed && styles.removed]}>
            <TextInput
              value={r.number}
              onChangeText={(v) => change(r.i, { number: v })}
              editable={!r.removed}
              autoCapitalize="characters"
              style={[styles.input, styles.numberInput, { color: theme.text, borderColor: theme.backgroundSelected }]}
            />
            <View style={styles.stepper}>
              <Chip label="−" disabled={r.removed || r.sharing <= 1} onPress={() => change(r.i, { sharing: r.sharing - 1 })} />
              <ThemedText type="small" style={styles.beds}>
                {r.sharing} bed{r.sharing > 1 ? 's' : ''}
              </ThemedText>
              <Chip label="+" disabled={r.removed || r.sharing >= 12} onPress={() => change(r.i, { sharing: r.sharing + 1 })} />
            </View>
            <Chip label={r.isAc ? 'AC' : 'Non-AC'} disabled={r.removed} onPress={() => change(r.i, { isAc: !r.isAc })} />
            <TextInput
              value={r.rent}
              onChangeText={(v) => change(r.i, { rent: v })}
              editable={!r.removed}
              keyboardType="decimal-pad"
              placeholder="Rent"
              placeholderTextColor={theme.textSecondary}
              style={[styles.input, styles.rentInput, { color: theme.text, borderColor: theme.backgroundSelected }]}
            />
            <Chip label={r.removed ? 'Undo' : 'Remove'} onPress={() => change(r.i, { removed: !r.removed })} />
          </View>
        ))}
        {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
        <Button
          title={`Add ${kept.length} room${kept.length === 1 ? '' : 's'} · ${totalBeds} beds`}
          onPress={save}
          loading={loading}
          disabled={kept.length === 0 || floor === null}
        />
      </Card>
    </Screen>
  );
}

function Chip({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: theme.backgroundElement, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}>
      <ThemedText type="smallBold">{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  flex: { flex: 1 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.two,
    borderRadius: 12,
  },
  removed: { opacity: 0.45 },
  input: { minHeight: 36, borderWidth: 1, borderRadius: 8, paddingHorizontal: Spacing.two, fontSize: 15 },
  numberInput: { width: 72, fontWeight: '600' },
  rentInput: { width: 84 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one },
  beds: { minWidth: 48, textAlign: 'center' },
  chip: { minHeight: 36, minWidth: 36, paddingHorizontal: Spacing.two, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
});
