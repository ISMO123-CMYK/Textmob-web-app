import React from 'react';
import { Modal, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import { Alert } from '../../components/Alerts';
import { Ripple } from '../../components/Ripple';
import { Text } from '../../components/Text';
import { useTheme } from '../../context/ThemeContext';
import type { Post } from '../../api/posts';

export const snapLink = (id: Post['id']) => 'https://textmob.web.app/snaps/' + encodeURIComponent(id);

async function download(url: string) {
  try {
    if (Platform.OS === 'web') {
      const response = await fetch(url);
      if (!response.ok) throw new Error();
      const file = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = file;
      link.download = 'textmob-snap.' + (url.split('?')[0].match(/\.(mp4|webm|mov|jpg|png)$/i)?.[1] || 'mp4');
      link.click();
      setTimeout(() => URL.revokeObjectURL(file), 5000);
      return;
    }
    const library = require('expo-media-library') as typeof import('expo-media-library');
    if (!(await library.requestPermissionsAsync(true)).granted) {
      Alert.alert('Permission required', 'Allow Textmob to save media to your library.');
      return;
    }
    const ext = url.split('?')[0].match(/\.(mp4|webm|mov|jpg|jpeg|png|webp)$/i)?.[1] || 'mp4';
    const uri = FileSystem.cacheDirectory + 'snap-' + Date.now() + '.' + ext;
    try {
      const result = await FileSystem.downloadAsync(url, uri);
      if (result.status !== 200) throw new Error();
      await library.Asset.create(uri);
      Alert.alert('Snap saved to your library');
    } finally {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    }
  } catch { Alert.alert('Could not download this snap.'); }
}

export function SnapOptions({ item, media, saved, close, save, share, gift, react, signal }: {
  item: Post; media: string; saved: boolean; close: () => void; save: () => void; share: () => void;
  gift?: () => void; react: () => void; signal: (type: 'report' | 'not_interested') => void;
}) {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const row = (icon: React.ComponentProps<typeof Ionicons>['name'], label: string, action: () => void, color = colors.textPrimary) => (
    <Ripple accessibilityLabel={label} onPress={() => {
      close();
      // iOS cannot present the next native sheet until this one has dismissed.
      if (Platform.OS === 'ios') setTimeout(action, 350);
      else action();
    }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48, paddingHorizontal: 20 }}>
      <Ionicons name={icon} size={21} color={color} />
      <Text style={{ color, fontSize: 15, fontWeight: '600' }}>{label}</Text>
    </Ripple>
  );
  return <Modal transparent animationType="slide" onRequestClose={close}>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#02061777' }}>
      <Ripple accessibilityLabel="Dismiss snap options" onPress={close} style={{ flex: 1 }} />
      <View style={{ backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '90%', paddingBottom: Math.max(16, bottom) }}>
        <View style={{ backgroundColor: colors.border, width: 40, height: 5, borderRadius: 5, alignSelf: 'center', marginTop: 10 }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20 }}>
          <Text numberOfLines={1} style={{ flex: 1, color: colors.textPrimary, fontWeight: '800' }}>@{item.username}</Text>
          <Ripple accessibilityLabel="Close menu" onPress={close} style={{ padding: 10 }}>
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </Ripple>
        </View>
        <ScrollView>
          {row(saved ? 'bookmark' : 'bookmark-outline', saved ? 'Unsave snap' : 'Save snap', save)}
          {row('share-social-outline', 'Share snap', share)}
          {row('link-outline', 'Copy link', async () => {
            try { Alert.alert(await Clipboard.setStringAsync(snapLink(item.id)) ? 'Link copied' : 'Could not copy link'); }
            catch { Alert.alert('Could not copy link'); }
          })}
          {!!media && row('download-outline', 'Download', () => download(media))}
          {gift && row('gift-outline', 'Gift Mobcoins', gift, '#d97706')}
          {row('happy-outline', 'React', react)}
          <View style={{ height: 1, marginHorizontal: 18, backgroundColor: colors.border }} />
          {row('eye-off-outline', 'Not interested', () => signal('not_interested'), colors.textSecondary)}
          {row('flag-outline', 'Report', () => signal('report'), '#ef4444')}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
