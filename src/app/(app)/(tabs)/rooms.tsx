import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card, Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatDate } from '@/lib/dates';
import { useBedAvailability, useBeds, useRooms } from '@/lib/queries';
import { floorLabel, groupByFloor } from '@/lib/rooms';
import { BED_STATUS_LABELS, MANAGER_ROLES, type BedAvailability, type BedStatus, type Room } from '@/lib/types';
import { useActiveHostel } from '@/providers/hostel-provider';

export default function RoomsScreen() {
  const { hostel, role } = useActiveHostel();
  const canManage = MANAGER_ROLES.includes(role);
  const beds = useBedAvailability(hostel.id);
  const rooms = useRooms(hostel.id);
  const bedRows = useBeds(hostel.id);
  const bedStatus = new Map(bedRows.data?.map((b) => [b.id, b.status]));

  // Group today's beds by room, in room order.
  const bedsByRoom = new Map<string, BedAvailability[]>();
  for (const b of beds.data ?? []) bedsByRoom.set(b.room_id, [...(bedsByRoom.get(b.room_id) ?? []), b]);

  const openBed = (b: BedAvailability) => {
    if (b.student_id) router.push({ pathname: '/resident/[id]', params: { id: b.student_id } });
    else if (canManage && b.is_free) router.push({ pathname: '/resident-new', params: { bedId: b.bed_id } });
  };

  return (
    <Screen title="Rooms" subtitle="Beds and who is in them today" tabInset>
      {canManage ? (
        <View style={styles.actions}>
          <Button title="Add floor" onPress={() => router.push('/floor-new')} style={styles.flex} />
          <Button title="Add one room" variant="secondary" onPress={() => router.push('/room-new')} style={styles.flex} />
        </View>
      ) : null}
      <Button title="Vacancies" variant="secondary" onPress={() => router.push('/vacancy')} />
      {beds.isPending || rooms.isPending ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}
      {beds.error ? <ThemedText>{beds.error.message}</ThemedText> : null}
      {rooms.data?.length === 0 ? (
        <Card>
          <ThemedText type="smallBold">No rooms yet</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {canManage
              ? 'Add a whole floor of rooms at once, or one room at a time. Beds are created for you.'
              : 'An owner or manager needs to add rooms.'}
          </ThemedText>
        </Card>
      ) : null}
      {groupByFloor(rooms.data ?? []).map((group) => {
        const groupBeds = group.rooms.flatMap((r) => bedsByRoom.get(r.id) ?? []);
        const free = groupBeds.filter((b) => b.is_free).length;
        return (
          <View key={group.key} style={styles.group}>
            <View style={styles.groupHeader}>
              <View style={styles.flex}>
                <ThemedText type="smallBold">
                  {group.block ? `Block ${group.block} · ` : ''}
                  {floorLabel(group.floor)}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {group.rooms.length} room{group.rooms.length === 1 ? '' : 's'} · {free}/{groupBeds.length} beds free
                </ThemedText>
              </View>
              {canManage && group.floor !== null ? (
                <Button
                  title="Add rooms"
                  variant="secondary"
                  onPress={() =>
                    router.push({
                      pathname: '/floor-new',
                      params: { floor: String(group.floor), ...(group.block ? { block: group.block } : {}) },
                    })
                  }
                />
              ) : null}
            </View>
            {group.rooms.map((room) => (
              <RoomCard
                key={room.id}
                room={room}
                beds={bedsByRoom.get(room.id) ?? []}
                currency={hostel.currency}
                canManage={canManage}
                bedStatus={bedStatus}
                onBed={openBed}
              />
            ))}
          </View>
        );
      })}
    </Screen>
  );
}

function RoomCard({
  room,
  beds,
  currency,
  canManage,
  bedStatus,
  onBed,
}: {
  room: Room;
  beds: BedAvailability[];
  currency: string;
  canManage: boolean;
  bedStatus: Map<string, BedStatus>;
  onBed: (b: BedAvailability) => void;
}) {
  const theme = useTheme();
  const free = beds.filter((b) => b.is_free).length;
  return (
    <Card>
      <Pressable
        onPress={() => router.push({ pathname: '/room/[id]', params: { id: room.id } })}
        style={({ pressed }) => [styles.roomHeaderWrap, pressed && styles.pressed]}>
        <View style={styles.roomHeader}>
          <ThemedText type="smallBold" style={styles.flex}>
            Room {room.number}
          </ThemedText>
          <ThemedText type="small" style={{ color: free ? theme.success : theme.textSecondary }}>
            {free}/{beds.length} free
          </ThemedText>
          <ThemedText type="small" style={{ color: theme.accent }}>
            {canManage ? 'Edit ›' : 'Details ›'}
          </ThemedText>
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          {`${beds.length}-sharing · ${room.is_ac ? 'AC' : 'Non-AC'} · ${currency} ${room.monthly_rent}/bed`}
        </ThemedText>
      </Pressable>
      {beds.map((b) => (
        <Pressable
          key={b.bed_id}
          onPress={() => onBed(b)}
          style={({ pressed }) => [styles.bed, { backgroundColor: theme.background }, pressed && styles.pressed]}>
          <ThemedText type="smallBold">Bed {b.bed_label}</ThemedText>
          <ThemedText type="small" themeColor={b.is_free ? 'text' : 'textSecondary'} style={styles.flex}>
            {b.is_free
              ? 'Free'
              : b.student_name
                ? `Occupied · ${b.student_name}`
                : BED_STATUS_LABELS[bedStatus.get(b.bed_id) ?? 'blocked']}
            {b.occupied_until ? ` · until ${formatDate(b.occupied_until)}` : ''}
          </ThemedText>
          {b.is_free && canManage ? (
            <ThemedText type="small" style={{ color: theme.accent }}>
              Add resident
            </ThemedText>
          ) : null}
        </Pressable>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  group: { gap: Spacing.two },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginTop: Spacing.two },
  actions: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
  roomHeaderWrap: { gap: Spacing.half },
  roomHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  bed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: 12,
  },
  pressed: { opacity: 0.7 },
});
