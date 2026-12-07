import { useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useSubmit } from '@/hooks/use-submit';
import { useTheme } from '@/hooks/use-theme';
import { callFunction, folderUrl, sheetUrl, useDriveConnection, useDriveHostel } from '@/lib/drive';

type Props = { orgId: string; hostelId: string; isOwner: boolean };

/** Google Drive link and sync status for the active hostel. */
export function DriveCard({ orgId, hostelId, isOwner }: Props) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const connection = useDriveConnection(orgId);
  const conn = connection.data;
  const linked = !!conn && conn.status !== 'disconnected';
  const sync = useDriveHostel(hostelId, linked);
  const d = sync.data;
  const connect = useSubmit();
  const syncNow = useSubmit();
  const disconnect = useSubmit();
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  // After the web redirect back from Google: /settings?drive=connected|cancelled|error&message=…
  const params = useLocalSearchParams<{ drive?: string; message?: string }>();
  const [notice, setNotice] = useState<string | null>(() => outcomeText(params.drive, params.message));

  const refresh = () =>
    queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('drive-') });

  const runSync = async () => {
    await callFunction('drive-sync', { hostel_id: hostelId });
    await refresh();
  };

  const startConnect = () =>
    connect.run(async () => {
      setNotice(null);
      if (Platform.OS === 'web') {
        const returnUrl = `${window.location.origin}/settings`;
        const { url } = await callFunction<{ url: string }>('google-auth', {
          action: 'start',
          org_id: orgId,
          return_url: returnUrl,
        });
        window.location.assign(url); // comes back to /settings?drive=…
        return;
      }
      const returnUrl = Linking.createURL('/settings');
      const { url } = await callFunction<{ url: string }>('google-auth', {
        action: 'start',
        org_id: orgId,
        return_url: returnUrl,
      });
      const result = await WebBrowser.openAuthSessionAsync(url, returnUrl);
      connect.done();
      if (result.type !== 'success') return;
      const back = Linking.parse(result.url).queryParams ?? {};
      const outcome = typeof back.drive === 'string' ? back.drive : undefined;
      const message = typeof back.message === 'string' ? back.message : undefined;
      setNotice(outcomeText(outcome, message));
      await refresh();
      if (outcome === 'connected') {
        await runSync().catch((e: Error) => setNotice(`Connected, but the first sync failed: ${e.message}`));
      }
    });

  const doSync = () =>
    syncNow.run(async () => {
      await runSync();
      syncNow.done();
    });

  const doDisconnect = () =>
    disconnect.run(async () => {
      await callFunction('google-auth', { action: 'disconnect', org_id: orgId });
      await refresh();
      setConfirmingDisconnect(false);
      disconnect.done();
    });

  // Web: after the redirect back from Google, clear ?drive=… (so a reload doesn't repeat it) and run the first sync.
  const webOutcome = Platform.OS === 'web' ? params.drive : undefined;
  useEffect(() => {
    if (!webOutcome) return;
    router.setParams({ drive: undefined, message: undefined });
    if (webOutcome === 'connected') {
      void refresh();
      void runSync().catch((e: Error) => setNotice(`Connected, but the first sync failed: ${e.message}`));
    }
    // Runs once per redirect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webOutcome]);

  const error = connect.error ?? syncNow.error ?? disconnect.error;

  return (
    <Card>
      <ThemedText type="smallBold">Google Drive</ThemedText>
      {connection.isPending ? <ThemedText type="small" themeColor="textSecondary">Loading…</ThemedText> : null}

      {!connection.isPending && !linked ? (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            Keep a copy of every resident in Google Drive: a folder per resident with their ID-proof photos, and a
            Google Sheet of residents and monthly payments, dues and occupancy. Wardn can only see the files it
            creates.
          </ThemedText>
          {isOwner ? (
            <Button title="Connect Google Drive" onPress={startConnect} loading={connect.loading} />
          ) : (
            <ThemedText type="small" themeColor="textSecondary">
              Ask the hostel owner to connect Google Drive.
            </ThemedText>
          )}
        </>
      ) : null}

      {linked && conn ? (
        <>
          <ThemedText type="small">Linked to {conn.google_email ?? 'a Google account'}</ThemedText>
          {conn.status === 'error' ? (
            <ThemedText type="small" style={{ color: theme.danger }}>
              {conn.last_error ?? 'Google Drive needs to be reconnected.'}
            </ThemedText>
          ) : null}
          <ThemedText type="small" themeColor="textSecondary">
            {syncStatus(d)}
          </ThemedText>
          {d?.last_error && conn.status === 'connected' ? (
            <ThemedText type="small" style={{ color: theme.danger }}>
              Last sync failed: {d.last_error}
            </ThemedText>
          ) : null}
          <View style={styles.row}>
            {d?.folder_id ? (
              <Button
                title="Open folder"
                variant="secondary"
                style={styles.flex}
                onPress={() => WebBrowser.openBrowserAsync(folderUrl(d.folder_id!))}
              />
            ) : null}
            {d?.sheet_id ? (
              <Button
                title="Open sheet"
                variant="secondary"
                style={styles.flex}
                onPress={() => WebBrowser.openBrowserAsync(sheetUrl(d.sheet_id!))}
              />
            ) : null}
          </View>
          {conn.status === 'connected' ? (
            <Button title="Sync now" onPress={doSync} loading={syncNow.loading} />
          ) : isOwner ? (
            <Button title="Reconnect Google Drive" onPress={startConnect} loading={connect.loading} />
          ) : null}
          {isOwner ? (
            confirmingDisconnect ? (
              <View style={styles.row}>
                <Button
                  title="Keep linked"
                  variant="secondary"
                  style={styles.flex}
                  onPress={() => setConfirmingDisconnect(false)}
                />
                <Button
                  title="Disconnect"
                  variant="danger"
                  style={styles.flex}
                  onPress={doDisconnect}
                  loading={disconnect.loading}
                />
              </View>
            ) : (
              <Button title="Disconnect…" variant="secondary" onPress={() => setConfirmingDisconnect(true)} />
            )
          ) : null}
          {confirmingDisconnect ? (
            <ThemedText type="small" themeColor="textSecondary">
              Syncing stops and staff can no longer add or view ID-proof photos. Files already in Drive stay there.
            </ThemedText>
          ) : null}
        </>
      ) : null}

      {notice ? <ThemedText type="small">{notice}</ThemedText> : null}
      {error ? <ThemedText style={{ color: theme.danger }}>{error}</ThemedText> : null}
    </Card>
  );
}

function outcomeText(outcome: string | undefined, message: string | undefined) {
  if (outcome === 'connected') return 'Google Drive is connected. The first sync is running.';
  if (outcome === 'cancelled') return 'Google sign-in was cancelled.';
  if (outcome === 'error') return message ?? 'Could not connect Google Drive.';
  return null;
}

function syncStatus(d: ReturnType<typeof useDriveHostel>['data']) {
  if (!d) return 'Waiting for the first sync…';
  if (d.sync_started_at) return 'Syncing…';
  const last = d.last_synced_at ? `Last synced ${timeAgo(d.last_synced_at)}` : 'Not synced yet';
  return d.dirty_since ? `${last} · changes waiting (syncs within a minute)` : last;
}

function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
});
