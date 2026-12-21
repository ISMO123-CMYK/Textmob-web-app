import React, { useState, createContext, useContext } from 'react';
import { View, Modal, Platform, Share, Linking, ScrollView, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { navigationRef } from '../navigation/navigationRef';
import { setPendingChatShare } from '../louda/pendingShare';
import type { Post } from '../api/posts';
import { useTheme } from '../context/ThemeContext';
import { Text } from './Text';
import { Ripple } from './Ripple';
import { Alert } from './Alerts';

type Payload = { url: string; title: string; text?: string };
const ShareContext = createContext<(payload: Payload) => void>(() => {});
export const useShare = () => useContext(ShareContext);
export const Sharing = createContext(false);

export function postShare(post: Post, snap = post.type === 'snap'): Payload {
  return {
    title: (snap ? 'Snap' : 'Post') + ' by @' + post.username,
    text: post.text,
    url: 'https://textmob.web.app/' + (snap ? 'snaps/' : 'post/') + encodeURIComponent(post.id),
  };
}

export function ShareProvider({ children }: React.PropsWithChildren) {
  const [payload, set] = useState<Payload | null>(null);
  return <ShareContext.Provider value={set}>
    <Sharing.Provider value={!!payload}>{children}</Sharing.Provider>
    {payload && <Sheet {...payload} close={() => set(null)} />}
  </ShareContext.Provider>;
}

function Sheet({ title, url, text, close }: Payload & { close: () => void }) {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const [copied, setCopied] = useState(false);
  const message = title + '\n' + url;
  const encoded = encodeURIComponent(url);
  const platforms = [
    ['WhatsApp', 'https://wa.me/?text=' + encodeURIComponent(message)],
    ['X / Twitter', 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(title) + '&url=' + encoded],
    ['Telegram', 'https://t.me/share/url?url=' + encoded + '&text=' + encodeURIComponent(title)],
    ['Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + encoded],
  ];
  function afterClose(action: () => void) {
    close();
    if (Platform.OS === 'ios') setTimeout(action, 350);
    else action();
  }
  async function copy() {
    try {
      if (await Clipboard.setStringAsync(url)) { setCopied(true); return; }
    } catch { /* expose selectable link */ }
    afterClose(() => Alert.alert('Copy link', url));
  }
  async function external() {
    try {
      if (Platform.OS === 'web') await navigator.share({ title, url });
      else await Share.share(Platform.OS === 'ios' ? { message: title, url } : { title, message });
    } catch (error: any) {
      if (error?.name !== 'AbortError') Alert.alert('Unable to share', url);
    }
  }
  const choice = (label: string, icon: React.ComponentProps<typeof Ionicons>['name'], action: () => void) =>
    <Ripple accessibilityLabel={label} key={label} style={[styles.row, { backgroundColor: colors.track }]} onPress={action}>
      <Ionicons name={icon} size={18} color={colors.primary} />
      <Text style={{ fontWeight: '700', color: colors.textPrimary, fontSize: 13 }}>{label}</Text>
    </Ripple>;
  return <Modal transparent animationType="slide" onRequestClose={close}>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#02061777' }}>
      <Ripple accessibilityLabel="Dismiss share" style={{ flex: 1 }} onPress={close} />
      <View style={{ backgroundColor: colors.card, maxHeight: '90%', borderTopLeftRadius: 28, borderTopRightRadius: 28 }}>
        <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: Math.max(bottom, 18) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ flex: 1, color: colors.textPrimary, fontSize: 18, fontWeight: '800' }}>Share</Text>
            <Ripple accessibilityLabel="Close share" onPress={close} hitSlop={10}><Ionicons name="close" size={24} color={colors.textSecondary} /></Ripple>
          </View>
          <Text numberOfLines={1} style={{ color: colors.textPrimary, fontWeight: '700' }}>{title}</Text>
          {!!text && <Text numberOfLines={2} style={{ color: colors.textSecondary }}>{text}</Text>}
          <Text selectable style={{ color: colors.primary, fontSize: 12 }}>{url}</Text>
          {choice('Send in Messages', 'chatbubble-ellipses-outline', () => afterClose(() => {
            setPendingChatShare({ text: message, files: [] });
            navigationRef.navigate('Chats');
          }))}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {choice(copied ? 'Copied!' : 'Copy Link', 'link-outline', copy)}
            {(Platform.OS !== 'web' || !!navigator.share) && choice('More…', 'share-outline', () => afterClose(external))}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {platforms.map(([name, href]) => choice(name, 'open-outline', () => {
              Linking.openURL(href).catch(() => Alert.alert('Could not open ' + name));
            }))}
          </View>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({
  row: { flexGrow: 1, minWidth: '46%', borderRadius: 16, minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
});
