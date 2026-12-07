import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card, Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { supabase } from '@/lib/supabase';
import type { Hostel } from '@/lib/types';
import { useHostel } from '@/providers/hostel-provider';

const TYPES: Hostel['hostel_type'][] = ['boys', 'girls', 'co-ed'];

export default function CreateHostelScreen() {
  const { memberships, setActiveHostel } = useHostel();
  const queryClient = useQueryClient();
  const isFirst = memberships.length === 0;
  // Add new hostels to the organization the user already owns.
  const ownedOrgId = memberships.find((m) => m.role === 'owner')?.hostel.org_id ?? null;

  const [orgName, setOrgName] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [type, setType] = useState<Hostel['hostel_type']>('co-ed');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Blocks double taps that land before the disabled state re-renders.
  const submitting = useRef(false);

  const create = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setError(null);
    setLoading(true);
    const { data, error } = await supabase.rpc('create_hostel', {
      p_hostel_name: name.trim(),
      p_org_name: ownedOrgId ? null : orgName.trim() || null,
      p_org_id: ownedOrgId,
      p_city: city.trim() || null,
      p_address: address.trim() || null,
      p_phone: phone.trim() || null,
      p_hostel_type: type,
    });
    if (error) {
      submitting.current = false;
      setLoading(false);
      setError(error.message);
      return;
    }
    // Stay in the loading state until we've left this screen, so it can't be submitted again.
    setActiveHostel(data as string);
    await queryClient.invalidateQueries({ queryKey: ['memberships'] });
    // Stack.Protected only redirects when a guard turns off, so go to the dashboard ourselves.
    if (isFirst) router.replace('/');
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <Screen
      title={isFirst ? 'Set up your hostel' : 'Add a hostel'}
      subtitle={isFirst ? 'You can add more hostels later.' : undefined}>
      <Card>
        {!ownedOrgId ? (
          <TextField
            label="Business name (optional)"
            value={orgName}
            onChangeText={setOrgName}
            placeholder="e.g. Sunrise Hostels"
          />
        ) : null}
        <TextField label="Hostel name" value={name} onChangeText={setName} placeholder="e.g. Sunrise Boys Hostel" />
        <TextField label="City" value={city} onChangeText={setCity} />
        <TextField label="Address" value={address} onChangeText={setAddress} multiline />
        <TextField label="Contact phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <ThemedText type="small" themeColor="textSecondary">
          Hostel type
        </ThemedText>
        <View style={styles.row}>
          {TYPES.map((t) => (
            <Button
              key={t}
              title={t === 'co-ed' ? 'Co-ed' : t[0].toUpperCase() + t.slice(1)}
              variant={type === t ? 'primary' : 'secondary'}
              onPress={() => setType(t)}
              style={styles.flex}
            />
          ))}
        </View>
        {error ? <ThemedText style={styles.error}>{error}</ThemedText> : null}
        <Button title="Create hostel" onPress={create} loading={loading} disabled={!name.trim()} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
  error: { color: '#D93025' },
});
