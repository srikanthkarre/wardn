import { Stack } from 'expo-router';
import { ActivityIndicator, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Button } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { useHostel } from '@/providers/hostel-provider';

export default function AppLayout() {
  const { memberships, isLoading, error, refetch } = useHostel();

  if (isLoading) {
    return (
      <ThemedView style={styles.center}>
        <ActivityIndicator />
      </ThemedView>
    );
  }

  if (error) {
    return (
      <ThemedView style={styles.center}>
        <ThemedText>Could not load your hostels.</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {error.message}
        </ThemedText>
        <Button title="Try again" onPress={() => refetch()} />
      </ThemedView>
    );
  }

  const hasHostel = memberships.length > 0;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={hasHostel}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="room-new" options={{ presentation: 'modal', headerShown: true, title: 'Add room' }} />
        <Stack.Screen name="floor-new" options={{ presentation: 'modal', headerShown: true, title: 'Add rooms by floor' }} />
        <Stack.Screen
          name="resident-new"
          options={{ presentation: 'modal', headerShown: true, title: 'Add resident' }}
        />
        <Stack.Screen name="resident/[id]" options={{ headerShown: true, title: 'Resident' }} />
        <Stack.Screen name="room/[id]" options={{ headerShown: true, title: 'Room' }} />
        <Stack.Screen name="payment-new" options={{ presentation: 'modal', headerShown: true, title: 'Record payment' }} />
        <Stack.Screen name="charge-new" options={{ presentation: 'modal', headerShown: true, title: 'Add damage charge' }} />
        <Stack.Screen name="movements" options={{ headerShown: true, title: 'Moving in & out' }} />
        <Stack.Screen name="vacancy" options={{ headerShown: true, title: 'Vacancies' }} />
      </Stack.Protected>
      <Stack.Screen
        name="create-hostel"
        options={hasHostel ? { presentation: 'modal', headerShown: true, title: 'Add hostel' } : undefined}
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.three, padding: Spacing.four },
});
