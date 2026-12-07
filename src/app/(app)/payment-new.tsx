import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { DateField } from '@/components/ui/date-field';
import { Card, Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { formatDate, formatMoney, todayISO } from '@/lib/dates';
import { invalidateHostelData, useBalances, useStudent } from '@/lib/queries';
import { supabase } from '@/lib/supabase';
import { PAYMENT_METHOD_LABELS, type PaymentMethod, type PaymentPurpose } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

const PURPOSES: { value: PaymentPurpose; label: string }[] = [
  { value: 'dues', label: 'Rent & dues' },
  { value: 'advance', label: 'Advance received' },
  { value: 'advance_refund', label: 'Refund advance' },
];

export default function NewPaymentScreen() {
  const params = useLocalSearchParams<{ studentId: string; purpose?: PaymentPurpose }>();
  const { hostel } = useActiveHostel();
  const queryClient = useQueryClient();
  const theme = useTheme();
  const student = useStudent(params.studentId);
  const balances = useBalances(hostel.id);
  const account = balances.data?.find((b) => b.student_id === params.studentId);
  const owed = Math.max(account?.balance ?? 0, 0);
  const advance = account?.advance ?? 0;
  const { run, loading, error } = useSubmit();

  const [purpose, setPurpose] = useState<PaymentPurpose>(params.purpose ?? 'dues');
  // null = use the suggested amount for the purpose
  const [amount, setAmount] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [paidOn, setPaidOn] = useState<string | null>(todayISO());
  const [note, setNote] = useState('');

  const suggested = purpose === 'dues' ? owed : purpose === 'advance_refund' ? advance : 0;
  const amountText = amount ?? (suggested > 0 ? String(suggested) : '');

  const methods: PaymentMethod[] =
    purpose === 'dues' && advance > 0
      ? ['cash', 'upi', 'bank', 'card', 'advance']
      : purpose === 'advance_refund'
        ? ['cash', 'upi', 'bank']
        : ['cash', 'upi', 'bank', 'card'];
  const methodValue = methods.includes(method) ? method : 'cash';

  const save = () =>
    run(async () => {
      const value = Number(amountText);
      if (!amountText || !Number.isFinite(value) || value <= 0) return 'Enter an amount above zero.';
      if (!paidOn) return 'Enter the payment date.';
      const { error } = await supabase.rpc('record_payment', {
        p_student_id: params.studentId,
        p_amount: value,
        p_paid_on: paidOn,
        p_method: methodValue,
        p_purpose: purpose,
        p_note: note.trim() || null,
      });
      if (error) return error.message;
      await invalidateHostelData(queryClient);
      if (router.canGoBack()) router.back();
      else router.replace({ pathname: '/resident/[id]', params: { id: params.studentId } });
    });

  return (
    <Screen>
      <Card>
        <ThemedText type="smallBold">{student.data?.full_name ?? 'Resident'}</ThemedText>
        {account ? (
          <ThemedText type="small" themeColor="textSecondary">
            {account.balance > 0
              ? `Owes ${formatMoney(account.balance, hostel.currency)}${
                  account.oldest_unpaid_due ? ` · unpaid since ${formatDate(account.oldest_unpaid_due)}` : ''
                }`
              : account.balance < 0
                ? `Paid ahead by ${formatMoney(-account.balance, hostel.currency)}`
                : 'All dues paid'}
            {advance > 0 ? ` · advance held ${formatMoney(advance, hostel.currency)}` : ''}
          </ThemedText>
        ) : (
          <ThemedText type="small" themeColor="textSecondary">
            Loading balance…
          </ThemedText>
        )}
      </Card>

      <Card>
        <Choice
          label="This payment is for"
          options={PURPOSES.filter((p) => p.value !== 'advance_refund' || advance > 0)}
          value={purpose}
          onChange={(p) => {
            setPurpose(p);
            setAmount(null);
          }}
        />
        <TextField
          label={`Amount (${hostel.currency})`}
          value={amountText}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder="0"
        />
        <Choice
          label={purpose === 'advance_refund' ? 'Paid back by' : 'Paid by'}
          options={methods.map((m) => ({
            value: m,
            label: m === 'advance' ? `From advance (${formatMoney(advance, hostel.currency)})` : PAYMENT_METHOD_LABELS[m],
          }))}
          value={methodValue}
          onChange={setMethod}
        />
        <DateField
          label="Date"
          initial={paidOn}
          onChange={setPaidOn}
          validate={(iso) => (iso > todayISO() ? 'Can’t be in the future' : null)}
        />
        <TextField
          label="Note (optional)"
          value={note}
          onChangeText={setNote}
          placeholder={methodValue === 'upi' || methodValue === 'bank' ? 'e.g. UPI reference' : ''}
        />
        {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
        <Button
          title={
            purpose === 'advance_refund'
              ? `Record refund of ${formatMoney(Number(amountText) || 0, hostel.currency)}`
              : `Record ${formatMoney(Number(amountText) || 0, hostel.currency)}`
          }
          onPress={save}
          loading={loading}
          disabled={!amountText}
        />
      </Card>
    </Screen>
  );
}
