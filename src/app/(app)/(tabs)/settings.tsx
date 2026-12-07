import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';

import { DriveCard } from '@/components/drive-card';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card, Screen } from '@/components/ui/screen';
import { supabase } from '@/lib/supabase';
import { ROLE_LABELS, STAFF_ROLES } from '@/lib/types';
import { useAuth } from '@/providers/auth-provider';
import { useActiveHostel, useHostel } from '@/providers/hostel-provider';

export default function SettingsScreen() {
  const { session } = useAuth();
  const { memberships, setActiveHostel } = useHostel();
  const active = useActiveHostel();
  const queryClient = useQueryClient();
  const isOwner = memberships.some((m) => m.role === 'owner');

  const signOut = async () => {
    await supabase.auth.signOut();
    queryClient.clear();
  };

  return (
    <Screen title="Settings" tabInset>
      <Card>
        <ThemedText type="smallBold">Account</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {session?.user.email}
        </ThemedText>
      </Card>

      <Card>
        <ThemedText type="smallBold">Hostels</ThemedText>
        {memberships.map((m) => (
          <Button
            key={m.id}
            title={`${m.hostel.name} (${ROLE_LABELS[m.role]})`}
            variant={m.hostel_id === active.hostel_id ? 'primary' : 'secondary'}
            onPress={() => setActiveHostel(m.hostel_id)}
          />
        ))}
        {isOwner ? (
          <Button title="Add another hostel" variant="secondary" onPress={() => router.push('/create-hostel')} />
        ) : null}
      </Card>

      {STAFF_ROLES.includes(active.role) ? (
        <DriveCard orgId={active.hostel.org_id} hostelId={active.hostel_id} isOwner={active.role === 'owner'} />
      ) : null}

      <Button title="Sign out" variant="danger" onPress={signOut} />
    </Screen>
  );
}
