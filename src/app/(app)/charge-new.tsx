import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Card, Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { todayISO } from '@/lib/dates';
import { invalidateHostelData, useStudent } from '@/lib/queries';
import { supabase } from '@/lib/supabase';
import { useActiveHostel } from '@/providers/hostel-provider';

/** Charge a resident for damage. Rent is billed automatically and never entered here. */
export default function NewChargeScreen() {
  const { studentId } = useLocalSearchParams<{ studentId: string }>();
  const { hostel } = useActiveHostel();
  const queryClient = useQueryClient();
  const theme = useTheme();
  const student = useStudent(studentId);
  const { run, loading, error } = useSubmit();

  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState<string | null>(todayISO());

  const save = () =>
    run(async () => {
      const value = Number(amount);
      if (!description.trim()) return 'Describe the damage.';
      if (!amount || !Number.isFinite(value) || value <= 0) return 'Enter an amount above zero.';
      if (!dueDate) return 'Enter the date.';
      const { error } = await supabase.from('charges').insert({
        hostel_id: hostel.id,
        student_id: studentId,
        kind: 'damage',
        description: description.trim(),
        amount: value,
        due_date: dueDate,
      });
      if (error) return error.message;
      await invalidateHostelData(queryClient);
      if (router.canGoBack()) router.back();
      else router.replace({ pathname: '/resident/[id]', params: { id: studentId } });
    });

  return (
    <Screen>
      <Card>
        <ThemedText type="smallBold">{student.data?.full_name ?? 'Resident'}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Added to their dues. They can pay it like rent, or you can take it from their advance.
        </ThemedText>
        <TextField
          label="What was damaged"
          value={description}
          onChangeText={setDescription}
          placeholder="e.g. Broken chair, room 101"
        />
        <TextField
          label={`Amount (${hostel.currency})`}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
        />
        <DateField label="Date" initial={dueDate} onChange={setDueDate} />
        {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
        <Button title="Add damage charge" onPress={save} loading={loading} disabled={!description.trim() || !amount} />
      </Card>
    </Screen>
  );
}
