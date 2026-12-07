import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { formatDate } from '@/lib/dates';
import { callFunction, useDriveConnection, useIdProofImage, useIdProofs } from '@/lib/drive';
import type { IdProofFile } from '@/lib/types';

type Props = { studentId: string; orgId: string; canEdit: boolean };

/** ID-proof photos, stored only in the resident's Google Drive folder. */
export function IdProofsCard({ studentId, orgId, canEdit }: Props) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const connection = useDriveConnection(orgId);
  const linked = connection.data?.status === 'connected';
  const files = useIdProofs(studentId);
  const add = useSubmit();
  const [open, setOpen] = useState<string | null>(null);

  const pick = (source: 'camera' | 'library') =>
    add.run(async () => {
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, base64: true };
      if (source === 'camera' && Platform.OS !== 'web') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) return 'Allow camera access in Settings to take a photo.';
      }
      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync(options)
          : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !result.assets?.[0]) {
        add.done();
        return;
      }
      const asset = result.assets[0];
      if (!asset.base64) return 'Could not read the photo. Try another one.';
      await callFunction('drive-files', {
        action: 'upload',
        student_id: studentId,
        base64: asset.base64,
        mime_type: asset.mimeType ?? 'image/jpeg',
      });
      await queryClient.invalidateQueries({ queryKey: ['id-proofs', studentId] });
      add.done();
    });

  const list = files.data ?? [];

  return (
    <Card>
      <ThemedText type="smallBold">ID proof photos</ThemedText>
      {!connection.isPending && !linked ? (
        <ThemedText type="small" themeColor="textSecondary">
          {connection.data?.status === 'error'
            ? 'Google Drive needs to be reconnected (Settings) before photos can be added or viewed.'
            : 'Photos are kept in Google Drive. Connect Google Drive in Settings to add them.'}
        </ThemedText>
      ) : null}
      {linked && list.length === 0 && !files.isPending ? (
        <ThemedText type="small" themeColor="textSecondary">
          No photos yet.
        </ThemedText>
      ) : null}
      {linked && list.length ? (
        <View style={styles.grid}>
          {list.map((f) => (
            <Thumb key={f.id} file={f} selected={open === f.id} onPress={() => setOpen(open === f.id ? null : f.id)} />
          ))}
        </View>
      ) : null}
      {linked && open ? (
        <Viewer
          key={open}
          file={list.find((f) => f.id === open)!}
          studentId={studentId}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {linked && canEdit ? (
        <View style={styles.row}>
          <Button
            title="Take photo"
            variant="secondary"
            style={styles.flex}
            onPress={() => pick('camera')}
            disabled={add.loading}
          />
          <Button
            title="Choose photo"
            variant="secondary"
            style={styles.flex}
            onPress={() => pick('library')}
            disabled={add.loading}
          />
        </View>
      ) : null}
      {add.loading ? (
        <ThemedText type="small" themeColor="textSecondary">
          Uploading to Google Drive…
        </ThemedText>
      ) : null}
      {add.error ? <ThemedText style={{ color: theme.danger }}>{add.error}</ThemedText> : null}
    </Card>
  );
}

function Thumb({ file, selected, onPress }: { file: IdProofFile; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  const image = useIdProofImage(file.id);
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={file.file_name}
      style={[styles.thumb, { backgroundColor: theme.background, borderColor: selected ? theme.accent : 'transparent' }]}>
      {image.data ? (
        <Image source={{ uri: image.data }} style={styles.fill} contentFit="cover" />
      ) : image.error ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.thumbText}>
          Unavailable
        </ThemedText>
      ) : (
        <ActivityIndicator />
      )}
    </Pressable>
  );
}

function Viewer({
  file,
  studentId,
  canEdit,
  onClose,
}: {
  file: IdProofFile;
  studentId: string;
  canEdit: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const image = useIdProofImage(file.id);
  const remove = useSubmit();
  const [confirming, setConfirming] = useState(false);

  const doRemove = () =>
    remove.run(async () => {
      await callFunction('drive-files', { action: 'delete', file_id: file.id });
      await queryClient.invalidateQueries({ queryKey: ['id-proofs', studentId] });
      onClose();
    });

  return (
    <View style={styles.viewer}>
      {image.data ? <Image source={{ uri: image.data }} style={styles.large} contentFit="contain" /> : null}
      {image.error ? <ThemedText type="small">{image.error.message}</ThemedText> : null}
      <ThemedText type="small" themeColor="textSecondary">
        {file.file_name} · added {formatDate(file.created_at.slice(0, 10))}
      </ThemedText>
      {canEdit ? (
        confirming ? (
          <View style={styles.row}>
            <Button title="Keep" variant="secondary" style={styles.flex} onPress={() => setConfirming(false)} />
            <Button title="Remove photo" variant="danger" style={styles.flex} onPress={doRemove} loading={remove.loading} />
          </View>
        ) : (
          <Button title="Remove…" variant="secondary" onPress={() => setConfirming(true)} />
        )
      ) : null}
      {confirming ? (
        <ThemedText type="small" themeColor="textSecondary">
          The photo moves to the Google Drive bin, where it can be restored for 30 days.
        </ThemedText>
      ) : null}
      {remove.error ? <ThemedText style={{ color: theme.danger }}>{remove.error}</ThemedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  thumb: {
    width: 88,
    height: 88,
    borderRadius: 10,
    borderWidth: 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbText: { textAlign: 'center' },
  fill: { width: '100%', height: '100%' },
  viewer: { gap: Spacing.two },
  large: { width: '100%', aspectRatio: 4 / 3, borderRadius: 12 },
  row: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
});
