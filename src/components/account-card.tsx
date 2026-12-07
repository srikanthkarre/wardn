import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { formatDate, formatMoney, parseISODate } from '@/lib/dates';
import { invalidateHostelData, useBalances, useLedger } from '@/lib/queries';
import { supabase } from '@/lib/supabase';
import { PAYMENT_METHOD_LABELS, type Charge, type Payment } from '@/lib/types';

type Props = { hostelId: string; studentId: string; currency: string; canVoid: boolean };

type Entry =
  | { type: 'charge'; date: string; sort: string; item: Charge }
  | { type: 'payment'; date: string; sort: string; item: Payment };

const PAGE = 12;

/** Balance, advance and statement for one resident. Finance roles only. */
export function AccountCard({ hostelId, studentId, currency, canVoid }: Props) {
  const theme = useTheme();
  const balances = useBalances(hostelId);
  const ledger = useLedger(hostelId, studentId);
  const [showAll, setShowAll] = useState(false);
  const account = balances.data?.find((b) => b.student_id === studentId);
  const money = (n: number) => formatMoney(n, currency);

  const entries: Entry[] = [
    ...(ledger.data?.charges ?? []).map((c) => ({ type: 'charge' as const, date: c.due_date, sort: `${c.due_date}|0|${c.created_at}`, item: c })),
    ...(ledger.data?.payments ?? []).map((p) => ({ type: 'payment' as const, date: p.paid_on, sort: `${p.paid_on}|1|${p.created_at}`, item: p })),
  ].sort((a, b) => b.sort.localeCompare(a.sort));
  const shown = showAll ? entries : entries.slice(0, PAGE);

  const balance = account?.balance ?? 0;
  const advance = account?.advance ?? 0;

  return (
    <Card>
      <ThemedText type="smallBold">Account</ThemedText>
      {balances.error || ledger.error ? <ThemedText>{(balances.error ?? ledger.error)?.message}</ThemedText> : null}
      <View style={styles.summary}>
        <View style={styles.flex}>
          <ThemedText
            type="subtitle"
            style={{ color: balance > 0 ? theme.danger : theme.success }}>
            {balance > 0 ? money(balance) : balance < 0 ? `+${money(-balance)}` : money(0)}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {balance > 0
              ? `Due${account?.oldest_unpaid_due ? ` · unpaid since ${formatDate(account.oldest_unpaid_due)}` : ''}`
              : balance < 0
                ? 'Paid ahead'
                : 'All dues paid'}
          </ThemedText>
        </View>
        <View>
          <ThemedText type="subtitle">{money(advance)}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Advance held
          </ThemedText>
        </View>
      </View>

      <View style={styles.actions}>
        <Button
          title="Record payment"
          onPress={() => router.push({ pathname: '/payment-new', params: { studentId } })}
          style={styles.flex}
        />
        <Button
          title="Add damage"
          variant="secondary"
          onPress={() => router.push({ pathname: '/charge-new', params: { studentId } })}
          style={styles.flex}
        />
      </View>
      {advance > 0 ? (
        <Button
          title={`Refund advance (${money(advance)})`}
          variant="secondary"
          onPress={() => router.push({ pathname: '/payment-new', params: { studentId, purpose: 'advance_refund' } })}
        />
      ) : null}

      <ThemedText type="smallBold">Statement</ThemedText>
      {ledger.isPending ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}
      {ledger.data && entries.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          Nothing billed or paid yet. Rent is billed on the 1st of each month from the move-in date.
        </ThemedText>
      ) : null}
      {shown.map((e) =>
        e.type === 'charge' ? (
          <ChargeLine key={e.item.id} charge={e.item} money={money} />
        ) : (
          <PaymentLine key={e.item.id} payment={e.item} money={money} canVoid={canVoid} />
        ),
      )}
      {entries.length > PAGE ? (
        <Pressable onPress={() => setShowAll(!showAll)}>
          <ThemedText type="small" style={{ color: theme.accent }}>
            {showAll ? 'Show less' : `Show all ${entries.length}`}
          </ThemedText>
        </Pressable>
      ) : null}
    </Card>
  );
}

function rentLabel(c: Charge) {
  if (!c.period_start || !c.period_end) return 'Rent';
  const start = parseISODate(c.period_start);
  const end = parseISODate(c.period_end);
  if (!start || !end) return 'Rent';
  const month = start.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  const monthEnd = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  const full = start.getDate() === 1 && end.getDate() === monthEnd;
  if (full) return `Rent · ${month}`;
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  return `Rent · ${start.getDate()}–${end.getDate()} ${month} (${days} day${days === 1 ? '' : 's'})`;
}

function ChargeLine({ charge, money }: { charge: Charge; money: (n: number) => string }) {
  const theme = useTheme();
  return (
    <View style={[styles.line, { backgroundColor: theme.background }]}>
      <View style={styles.flex}>
        <ThemedText type="small">{charge.kind === 'rent' ? rentLabel(charge) : `Damage · ${charge.description}`}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Due {formatDate(charge.due_date)}
        </ThemedText>
      </View>
      <ThemedText type="smallBold">{money(charge.amount)}</ThemedText>
    </View>
  );
}

function PaymentLine({ payment, money, canVoid }: { payment: Payment; money: (n: number) => string; canVoid: boolean }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const { run, loading, error } = useSubmit();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const voided = !!payment.voided_at;

  const title =
    payment.purpose === 'advance'
      ? 'Advance received'
      : payment.purpose === 'advance_refund'
        ? 'Advance refunded'
        : payment.method === 'advance'
          ? 'Paid from advance'
          : 'Payment';
  // Money in shows as −, since it reduces what is owed; refunds are money out.
  const sign = payment.purpose === 'advance_refund' ? '' : '−';
  const color = voided ? theme.textSecondary : payment.purpose === 'advance_refund' ? theme.text : theme.success;

  const voidIt = () =>
    run(async () => {
      if (!reason.trim()) return 'Give a reason.';
      const { error } = await supabase.rpc('void_payment', { p_payment_id: payment.id, p_reason: reason.trim() });
      if (error) return error.message;
      await invalidateHostelData(queryClient);
    });

  return (
    <View style={[styles.line, styles.column, { backgroundColor: theme.background }, voided && styles.voided]}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <ThemedText type="small" style={voided && styles.struck}>
            {title} · Receipt #{payment.receipt_no}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {formatDate(payment.paid_on)}
            {payment.method !== 'advance' ? ` · ${PAYMENT_METHOD_LABELS[payment.method]}` : ''}
            {payment.note ? ` · ${payment.note}` : ''}
          </ThemedText>
          {voided ? (
            <ThemedText type="small" style={{ color: theme.danger }}>
              Void: {payment.void_reason}
            </ThemedText>
          ) : null}
        </View>
        <ThemedText type="smallBold" style={[{ color }, voided && styles.struck]}>
          {payment.purpose === 'advance' ? '' : sign}
          {money(payment.amount)}
        </ThemedText>
      </View>
      {canVoid && !voided ? (
        voiding ? (
          <>
            <TextField label="Why void this payment?" value={reason} onChangeText={setReason} placeholder="e.g. Entered twice" error={error} />
            <View style={styles.actions}>
              <Button title="Keep" variant="secondary" onPress={() => setVoiding(false)} style={styles.flex} />
              <Button title={`Void receipt #${payment.receipt_no}`} variant="danger" onPress={voidIt} loading={loading} style={styles.flex} />
            </View>
          </>
        ) : (
          <Pressable onPress={() => setVoiding(true)}>
            <ThemedText type="small" themeColor="textSecondary">
              Void…
            </ThemedText>
          </Pressable>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  summary: { flexDirection: 'row', gap: Spacing.three, alignItems: 'flex-start' },
  actions: { flexDirection: 'row', gap: Spacing.two },
  line: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three, borderRadius: 12 },
  column: { flexDirection: 'column', alignItems: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  voided: { opacity: 0.6 },
  struck: { textDecorationLine: 'line-through' },
});
