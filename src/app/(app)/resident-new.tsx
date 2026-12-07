import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { BedPicker, isBookable } from '@/components/bed-picker';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { DateField } from '@/components/ui/date-field';
import { Card, Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { useBedsOnDay } from '@/hooks/use-beds-on-day';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { formatDate, formatMoney, parseISODate, todayISO } from '@/lib/dates';
import { floorLabel } from '@/lib/rooms';
import { invalidateHostelData } from '@/lib/queries';
import { supabase } from '@/lib/supabase';
import { useActiveHostel } from '@/providers/hostel-provider';

const GENDERS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
] as const;
const ID_TYPES = ['Aadhaar', 'PAN', 'Passport', 'Driving licence', 'Other'].map((t) => ({ value: t, label: t }));

type Gender = (typeof GENDERS)[number]['value'];

export default function NewResidentScreen() {
  const { bedId, startDate: startParam } = useLocalSearchParams<{ bedId?: string; startDate?: string }>();
  const { hostel } = useActiveHostel();
  const queryClient = useQueryClient();
  const theme = useTheme();
  const { run, loading, error } = useSubmit();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gender, setGender] = useState<Gender | null>(
    hostel.hostel_type === 'boys' ? 'male' : hostel.hostel_type === 'girls' ? 'female' : null,
  );
  // DOB: the parsed date, plus the raw text to tell 'empty' from 'half typed'.
  const [dob, setDob] = useState<string | null>(null);
  const [dobText, setDobText] = useState('');
  const [institution, setInstitution] = useState('');
  const [course, setCourse] = useState('');
  const [idType, setIdType] = useState<string | null>(null);
  const [idNumber, setIdNumber] = useState('');
  const [address, setAddress] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianRelation, setGuardianRelation] = useState('');
  const [emergency, setEmergency] = useState('');

  const initialStart = startParam && parseISODate(startParam) ? startParam : todayISO();
  const [startDate, setStartDate] = useState<string | null>(initialStart);
  const [selectedBed, setSelectedBed] = useState<string | null>(bedId ?? null);
  // null = use the room's rent
  const [rent, setRent] = useState<string | null>(null);
  const [deposit, setDeposit] = useState('');
  const [advanceMethod, setAdvanceMethod] = useState<'cash' | 'upi' | 'bank' | 'card'>('cash');

  // Same queries as the picker (shared cache); used for the selection summary.
  const bedsOnDay = useBedsOnDay(hostel.id, startDate ?? initialStart);
  const bed = startDate ? bedsOnDay.data?.all.find((b) => b.bed.id === selectedBed) : undefined;
  const roomRent = bed?.room.monthly_rent;
  const rentText = rent ?? (roomRent !== undefined ? String(roomRent) : '');
  const today = todayISO();

  const save = () =>
    run(async () => {
      if (!startDate) return 'Enter the move-in date.';
      if (dobText && !dob) return 'Check the date of birth.';
      if (!selectedBed || !bed) return 'Pick a bed.';
      if (!isBookable(bed)) return 'That bed is not free from the move-in date. Pick another bed.';
      const rentValue = Number(rentText);
      const depositValue = Number(deposit || 0);
      if (!rentText || !Number.isFinite(rentValue) || rentValue < 0) return 'Enter the monthly rent.';
      if (!Number.isFinite(depositValue) || depositValue < 0) return 'Enter the advance as a number.';

      const orNull = (v: string) => v.trim() || null;
      const { data, error } = await supabase.rpc('onboard_resident', {
        p_hostel_id: hostel.id,
        p_student: {
          full_name: fullName.trim(),
          phone: orNull(phone),
          email: orNull(email),
          gender,
          date_of_birth: dob,
          id_proof_type: idType,
          id_proof_number: orNull(idNumber),
          institution: orNull(institution),
          course_or_role: orNull(course),
          permanent_address: orNull(address),
          guardian_name: orNull(guardianName),
          guardian_phone: orNull(guardianPhone),
          guardian_relation: orNull(guardianRelation),
          emergency_contact: orNull(emergency),
        },
        p_bed_id: selectedBed,
        p_start_date: startDate,
        p_monthly_rent: rentValue,
        p_deposit: depositValue,
      });
      if (error) return error.message;
      const studentId = data as string;

      // Record the advance as a payment so it shows in their account and can be refunded later.
      let advanceFailed = false;
      if (depositValue > 0) {
        const paid = await supabase.rpc('record_payment', {
          p_student_id: studentId,
          p_amount: depositValue,
          p_paid_on: todayISO(),
          p_method: advanceMethod,
          p_purpose: 'advance',
        });
        advanceFailed = !!paid.error;
      }
      await invalidateHostelData(queryClient);
      router.replace({ pathname: '/resident/[id]', params: { id: studentId } });
      // The resident exists either way; if the advance didn't save, open the payment form to retry.
      if (advanceFailed) router.push({ pathname: '/payment-new', params: { studentId, purpose: 'advance' } });
    });

  return (
    <Screen>
      <Card>
        <ThemedText type="smallBold">Resident</ThemedText>
        <TextField label="Full name" value={fullName} onChangeText={setFullName} autoComplete="name" />
        <TextField label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <TextField
          label="Email (optional)"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
        />
        <Choice label="Gender" options={GENDERS} value={gender} onChange={setGender} />
        <DateField
          label="Date of birth (optional)"
          onChange={(iso, text) => {
            setDob(iso);
            setDobText(text);
          }}
          validate={(iso) => (iso >= today ? 'Must be in the past' : iso < '1900-01-01' ? 'Check the year' : null)}
        />
        <TextField label="College / company" value={institution} onChangeText={setInstitution} />
        <TextField label="Course / role (optional)" value={course} onChangeText={setCourse} />
        <Choice label="ID proof" options={ID_TYPES} value={idType} onChange={setIdType} />
        {idType ? <TextField label={`${idType} number`} value={idNumber} onChangeText={setIdNumber} /> : null}
        <TextField label="Permanent address" value={address} onChangeText={setAddress} multiline />
      </Card>

      <Card>
        <ThemedText type="smallBold">Guardian & emergency</ThemedText>
        <TextField label="Guardian name" value={guardianName} onChangeText={setGuardianName} />
        <TextField label="Guardian phone" value={guardianPhone} onChangeText={setGuardianPhone} keyboardType="phone-pad" />
        <TextField
          label="Relation"
          value={guardianRelation}
          onChangeText={setGuardianRelation}
          placeholder="e.g. Father"
        />
        <TextField
          label="Emergency contact (if different)"
          value={emergency}
          onChangeText={setEmergency}
          placeholder="Name and phone"
        />
      </Card>

      <Card>
        <ThemedText type="smallBold">Stay</ThemedText>
        <DateField
          label="Move-in date"
          initial={initialStart}
          onChange={(iso) => {
            setStartDate(iso);
          }}
        />
        {startDate ? (
          <BedPicker
            hostelId={hostel.id}
            currency={hostel.currency}
            day={startDate}
            selectedBedId={selectedBed}
            onSelect={(b) => {
              setSelectedBed(b?.bed.id ?? null);
              setRent(null);
            }}
          />
        ) : (
          <ThemedText type="small" themeColor="textSecondary">
            Enter the move-in date to see which beds are free.
          </ThemedText>
        )}
      </Card>

      <Card>
        <ThemedText type="smallBold">Allotment</ThemedText>
        {bed ? (
          <>
            <ThemedText>
              {bed.room.block ? `Block ${bed.room.block} · ` : ''}
              {floorLabel(bed.room.floor)} · Room {bed.room.number} · Bed {bed.bed.label}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {bedsOnDay.data?.bedsByRoom.get(bed.room.id)?.length ?? bed.room.sharing}-sharing ·{' '}
              {bed.room.is_ac ? 'AC' : 'Non-AC'} · room rent {formatMoney(bed.room.monthly_rent, hostel.currency)}/bed
              {startDate ? ` · from ${formatDate(startDate)}` : ''}
            </ThemedText>
            {!isBookable(bed) ? (
              <ThemedText type="small" style={{ color: theme.danger }}>
                This bed is not free from the move-in date. Pick another bed.
              </ThemedText>
            ) : null}
          </>
        ) : (
          <ThemedText type="small" themeColor="textSecondary">
            No bed selected yet. Open a room above and tap a free bed.
          </ThemedText>
        )}
        <TextField
          label={`Monthly rent (${hostel.currency})`}
          value={rentText}
          onChangeText={setRent}
          keyboardType="decimal-pad"
        />
        <TextField
          label={`Advance received now (optional, ${hostel.currency})`}
          value={deposit}
          onChangeText={setDeposit}
          keyboardType="decimal-pad"
          placeholder="0"
        />
        {Number(deposit) > 0 ? (
          <Choice
            label="Advance paid by"
            options={[
              { value: 'cash', label: 'Cash' },
              { value: 'upi', label: 'UPI' },
              { value: 'bank', label: 'Bank transfer' },
              { value: 'card', label: 'Card' },
            ]}
            value={advanceMethod}
            onChange={setAdvanceMethod}
          />
        ) : null}
        <ThemedText type="small" themeColor="textSecondary">
          Rent is due on the 1st of every month. The first month is charged only for the days from move-in.
        </ThemedText>
        {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
        <Button
          title="Add resident"
          onPress={save}
          loading={loading}
          disabled={!fullName.trim() || !bed || !startDate}
        />
      </Card>
    </Screen>
  );
}

