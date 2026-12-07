import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Card, Screen } from '@/components/ui/screen';
import { Stepper } from '@/components/ui/stepper';
import { TextField } from '@/components/ui/text-field';
import { useTheme } from '@/hooks/use-theme';
import { useSubmit } from '@/hooks/use-submit';
import { invalidateHostelData } from '@/lib/queries';
import { supabase } from '@/lib/supabase';
import { useActiveHostel } from '@/providers/hostel-provider';

const AC = [
  { value: 'no', label: 'Non-AC' },
  { value: 'yes', label: 'AC' },
] as const;

export default function NewRoomScreen() {
  const { hostel } = useActiveHostel();
  const queryClient = useQueryClient();
  const theme = useTheme();
  const { run, loading, error } = useSubmit();

  const [block, setBlock] = useState('');
  const [floor, setFloor] = useState('');
  const [number, setNumber] = useState('');
  const [sharing, setSharing] = useState(2);
  const [ac, setAc] = useState<'yes' | 'no'>('no');
  const [rent, setRent] = useState('');
  const [notes, setNotes] = useState('');

  const save = () =>
    run(async () => {
      const rentValue = Number(rent || 0);
      if (!Number.isFinite(rentValue) || rentValue < 0) return 'Enter the rent as a number.';
      const floorValue = floor.trim() ? Number(floor) : null;
      if (floorValue !== null && !Number.isInteger(floorValue)) return 'Floor must be a whole number.';

      const { error } = await supabase.rpc('create_room', {
        p_hostel_id: hostel.id,
        p_number: number.trim(),
        p_sharing: sharing,
        p_monthly_rent: rentValue,
        p_block: block.trim() || null,
        p_floor: floorValue,
        p_is_ac: ac === 'yes',
        p_notes: notes.trim() || null,
      });
      if (error) {
        return error.code === '23505' ? 'A room with this number already exists in this block.' : error.message;
      }
      await invalidateHostelData(queryClient);
      if (router.canGoBack()) router.back();
      else router.replace('/rooms');
    });

  return (
    <Screen>
      <Card>
        <TextField label="Room number" value={number} onChangeText={setNumber} placeholder="e.g. 101" />
        <TextField label="Block / wing (optional)" value={block} onChangeText={setBlock} placeholder="e.g. A" />
        <TextField label="Floor (optional)" value={floor} onChangeText={setFloor} keyboardType="number-pad" />
        <Stepper
          label="Beds in this room"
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
        <TextField label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />
        {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
        <Button
          title={`Add room with ${sharing} bed${sharing > 1 ? 's' : ''}`}
          onPress={save}
          loading={loading}
          disabled={!number.trim()}
        />
      </Card>
    </Screen>
  );
}
