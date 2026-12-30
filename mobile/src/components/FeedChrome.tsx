import React from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { Ripple } from './Ripple';
import { Text } from './Text';

export const modes = [
  ['foryou', 'For You', 'compass-outline'],
  ['following', 'Following', 'person-add-outline'],
  ['trending', 'Trending', 'flame-outline'],
] as const;
export type FeedMode = typeof modes[number][0];
export const FeedContext = React.createContext({
  mode: 'foryou' as FeedMode,
  change: (_mode: FeedMode) => {},
});

export function FeedModes({ compact = false }: { compact?: boolean }) {
  const { mode, change } = React.useContext(FeedContext);
  const { colors } = useTheme();
  return (
    <View style={[s.track, compact ? { gap: 6 } : { backgroundColor: colors.track }]}>
      {modes.map(([id, label, icon]) => {
        const active = mode === id;
        const color = active ? '#fff' : colors.textSecondary;
        return (
          <Ripple key={id} accessibilityLabel={label} accessibilityState={{ selected: active }}
            onPress={() => change(id)} hitSlop={{ top: 5, bottom: 5 }}
            style={[s.choice, { flex: 1, height: 34, backgroundColor: active ? colors.brand : compact ? colors.track : 'transparent' }]}>
            {!compact && <Ionicons name={icon} size={14} color={color} />}
            <Text numberOfLines={1} style={[s.label, { color }]}>{label}</Text>
          </Ripple>
        );
      })}
    </View>
  );
}

export function FeedHeader({ navigation, refresh, snaps = false, children, onPosts }: {
  navigation: any; refresh: () => void; snaps?: boolean; children?: React.ReactNode; onPosts?: () => void;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < (snaps ? 405 : 360) * Math.max(1, fontScale);
  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: snaps ? 0 : 8, backgroundColor: colors.glass,
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
      <View style={s.top}>
        <Ripple accessibilityLabel="Textmob home" onPress={snaps ? onPosts : refresh}>
          <Text style={{ fontSize: 22, letterSpacing: -1.2, fontWeight: '900', color: colors.primary }}>textmob</Text>
        </Ripple>
        <View style={[s.track, { backgroundColor: colors.track, marginLeft: 'auto' }]}>
          {(['Posts', 'Snaps'] as const).map(label => {
            const active = (label === 'Snaps') === snaps;
            const color = active ? '#fff' : colors.textSecondary;
            return (
              <Ripple key={label} accessibilityState={{ selected: active }} accessibilityLabel={label}
                hitSlop={{ top: 6, bottom: 6 }} style={[s.choice, { paddingHorizontal: compact ? 7 : 12, height: 31 }, active && { backgroundColor: colors.brand }]}
                onPress={() => active ? refresh() : snaps ? onPosts?.() : navigation.navigate('Snaps')}>
                {!compact && <Ionicons name={label === 'Posts' ? 'list-outline' : 'play'} size={14} color={color} />}
                <Text style={[s.label, { color }]}>{label}</Text>
              </Ripple>
            );
          })}
        </View>
        <Ripple accessibilityLabel="Search Textmob" accessibilityHint="Search people, posts and topics"
          style={s.search} onPress={() => navigation.navigate('Search', { focusInput: true })}>
          <Ionicons name="search-outline" size={23} color={colors.textPrimary} />
        </Ripple>
        {children}
      </View>
      {!snaps && <FeedModes />}
    </View>
  );
}

const s = StyleSheet.create({
  search: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  top: { height: 56, gap: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 },
  track: { flexDirection: 'row', padding: 2, gap: 2, borderRadius: 26 },
  choice: { borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  label: { fontSize: 11, fontWeight: '700' },
});
