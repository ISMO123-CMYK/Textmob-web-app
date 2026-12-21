import React, { useSyncExternalStore } from 'react';
import { Alert as NativeAlert, Modal, Platform, ScrollView, View } from 'react-native';
import type { AlertButton, AlertOptions } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { Ripple } from './Ripple';
import { Text } from './Text';

// react-native-web's Alert.alert is a no-op, including confirmation callbacks.
type Dialog = { title: string; message?: string; buttons: AlertButton[]; options?: AlertOptions };
const queue: Dialog[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const current = () => queue[0];

export const Alert = Platform.OS !== 'web' ? NativeAlert : {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
    queue.push({ title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }], options });
    notify();
  },
};

export function AlertHost() {
  const dialog = useSyncExternalStore(subscribe, current, current);
  const { colors } = useTheme();
  if (!dialog) return null;
  const close = (button?: AlertButton) => {
    if (dialog !== current()) return;
    queue.shift();
    notify();
    if (button) button.onPress?.();
    else dialog.options?.onDismiss?.();
  };
  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => close(dialog.buttons.find(b => b.style === 'cancel'))}>
      <View style={{ flex: 1, backgroundColor: '#02061788', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <ScrollView style={{ flexGrow: 0, maxHeight: '85%', width: '100%', maxWidth: 400, borderRadius: 24, backgroundColor: colors.card }}
          contentContainerStyle={{ padding: 20, gap: 12 }}>
          <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 18, fontWeight: '800' }}>{dialog.title}</Text>
          {!!dialog.message && <Text style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 22 }}>{dialog.message}</Text>}
          {dialog.buttons.map((button, index) => (
            <Ripple key={index} onPress={() => close(button)} style={{ padding: 14, backgroundColor: colors.track, borderRadius: 18 }}>
              <Text style={{ textAlign: 'center', fontWeight: '700', color: button.style === 'destructive' ? '#ef4444' : colors.primary }}>{button.text || 'OK'}</Text>
            </Ripple>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
