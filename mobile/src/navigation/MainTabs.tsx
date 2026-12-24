import React, { useState, useMemo, Suspense } from 'react';
import { lazyScreen as lazy } from './lazyScreen';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { View, StyleSheet, Modal, ActivityIndicator, ScrollView, Image, useWindowDimensions } from 'react-native';
import { Text } from '../components/Text';
import { useAuth } from '../context/AuthContext';
import { FeedContext, FeedModes, type FeedMode } from '../components/FeedChrome';
import { useIsFocused } from '@react-navigation/native';
import Svg, { Defs, LinearGradient, Stop, Circle } from 'react-native-svg';
import { Ripple } from '../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { LIVE_STREAMING_ENABLED } from '../config/live';
import useNavBadges from '../hooks/useNavBadges';

// Eager imports here silently undid every `lazy()` in RootNavigator and put the
// whole app (Hall of Fame, Snaps, Menu + their data layer) in the entry bundle.
// Only Home is on the critical path at launch.
const HomeScreen = lazy(() => import('../screens/home/HomeScreen'));
const SnapsScreen = lazy(() => import('../screens/snaps/SnapsScreen'));
const MenuScreen = lazy(() => import('../screens/menu/MenuScreen'));

function TabFallback() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator size="small" color="#2B3EE8" />
    </View>
  );
}

function LazyTab({ Component, ...rest }: { Component: React.LazyExoticComponent<any>; [key: string]: any }) {
  return (
    <Suspense fallback={<TabFallback />}>
      <Component {...rest} />
    </Suspense>
  );
}

function LazyHome(props: any) {
  // A deep link can put the home tab underneath another screen. Defer its
  // bundle and feed requests until the tab is actually visited, then keep it.
  const focused = useIsFocused();
  const [visited, setVisited] = useState(focused);
  React.useEffect(() => { if (focused) setVisited(true); }, [focused]);
  return focused || visited ? <LazyTab Component={HomeScreen} {...props} /> : null;
}
const LazySnaps = (props: any) => <LazyTab Component={SnapsScreen} {...props} />;
const LazyMenu = (props: any) => <LazyTab Component={MenuScreen} {...props} />;

const Tab = createBottomTabNavigator();

type Icon = React.ComponentProps<typeof Ionicons>['name'];
const explore: [string, Icon, string][] = [
  ['Gists', 'chatbubbles-outline', 'Discussions'],
  ['Fame', 'trophy-outline', 'HallOfFame'],
  ['Wallet', 'wallet-outline', 'Wallet'],
  ['Saved', 'bookmark-outline', 'SavedPosts'],
  ['Discover', 'search-outline', 'Search'],
  ['More', 'ellipsis-horizontal', 'Menu'],
  ['About', 'information-circle-outline', 'About'],
];
const actions: [string, Icon, string, string][] = [
  ['Post', 'create-outline', 'CreatePost', "Share what's on your mind"],
  ['Snap', 'play-circle-outline', 'Snaps', 'Capture a moment'],
  LIVE_STREAMING_ENABLED
    ? ['Go Live', 'radio-outline', 'CreateLive', 'Broadcast to your people']
    : ['Gist', 'chatbubbles-outline', 'Discussions', 'Join a conversation'],
];

function Badge({ count }: { count: number }) {
  return count > 0 ? (
    <View style={s.badge}><Text style={{ color: 'white', fontSize: 10, fontWeight: '800' }}>{count > 99 ? '99+' : count}</Text></View>
  ) : null;
}

const BadgeContext = React.createContext<ReturnType<typeof useNavBadges> | null>(null);
export function NavigationProvider({ children }: React.PropsWithChildren) {
  const [mode, change] = useState<FeedMode>('foryou');
  const badges = useNavBadges();
  return <BadgeContext.Provider value={badges}>
    <FeedContext.Provider value={{ mode, change }}>{children}</FeedContext.Provider>
  </BadgeContext.Provider>;
}

export function Dock({ route, navigation, stacked = false, snapTools }: { route: string; navigation: any; stacked?: boolean;
  snapTools?: { search: () => void; refresh: () => void; create: () => void; onOpenChange: (open: boolean) => void } }) {
  const { colors: c, isDark } = useTheme();
  const { user } = useAuth();
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const feed = React.useContext(FeedContext);
  const badges = React.useContext(BadgeContext)!;
  const focused = useIsFocused();
  const [panel, setPanel] = useState<'menu' | 'create' | null>(null);
  const onOpenChange = snapTools?.onOpenChange;
  React.useEffect(() => {
    if (!focused) setPanel(null);
    onOpenChange?.(focused && !!panel);
  }, [focused, panel, onOpenChange]);
  if (!focused) return null;
  const expanded = panel === 'menu';
  const close = () => setPanel(null);
  const go = (name: string, params?: object) => {
    close();
    if (snapTools && name === 'Snaps') {
      setTimeout(snapTools.create, 350);
    } else if (stacked && ['Home', 'Menu', 'Snaps'].includes(name)) {
      navigation.popTo('MainTabs', { screen: name, params });
    } else navigation.navigate(name, params);
  };
  const create = (name: string) => go(name, name === 'Snaps' ? { create: Date.now() } : undefined);
  const tab = (label: string, icon: Icon, active: boolean, press: () => void, count = 0) => {
    const color = active ? c.primary : c.textSecondary;
    return (
      <Ripple accessibilityLabel={label} accessibilityState={{ selected: active }} style={s.tab} onPress={press}>
        <View style={[s.halo, active && { backgroundColor: isDark ? '#4555F242' : '#2B3EE815' }]}>
          <Ionicons name={icon} size={22} color={color} />
          <Badge count={count} />
        </View>
        <Text style={{ fontSize: 10, fontWeight: '700', color }}>{label}</Text>
      </Ripple>
    );
  };
  const soft = { backgroundColor: c.track };
  const caption = [s.caption, { color: c.textSecondary }];
  const surface = { backgroundColor: isDark ? 'rgba(22,26,36,0.97)' : 'rgba(255,255,255,0.96)', borderColor: c.border };
  const dock = (
    <View style={[s.bar, surface]}>
      {tab('Feed', 'home-outline', route === 'Home', () => go('Home', route === 'Home' ? { refresh: Date.now() } : undefined))}
      {tab('Snaps', 'play-circle-outline', route === 'Snaps', () => go('Snaps'))}
      <View style={s.tab}>
        <Ripple accessibilityLabel="Create" style={[s.plus, { borderColor: isDark ? '#161A24' : '#fff', marginTop: expanded ? 0 : -24 }]}
          onPress={() => setPanel('create')}>
          <Svg width={56} height={56} style={StyleSheet.absoluteFill}>
            <Defs><LinearGradient id="create" x2="1" y2="1"><Stop stopColor="#4555F2" /><Stop offset="1" stopColor="#2130CB" /></LinearGradient></Defs>
            <Circle cx={28} cy={28} r={28} fill="url(#create)" />
          </Svg>
          <Ionicons name="add" size={28} color="white" />
        </Ripple>
      </View>
      {tab('Messages', 'chatbubble-ellipses-outline', false, () => go('Chats'), badges.loudaUnread)}
      {tab('Menu', expanded ? 'close' : 'grid-outline', expanded || route === 'Menu',
        () => setPanel(expanded ? null : 'menu'), expanded ? 0 : badges.unreadNotifications)}
    </View>
  );
  const floating = [s.floating, { bottom: Math.max(bottom, 10) }];
  return (
    <>
      {snapTools ? (
        <Ripple accessibilityLabel="Open menu" accessibilityState={{ expanded }} onPress={() => setPanel('menu')}
          style={[s.round, soft, { alignItems: 'center', justifyContent: 'center' }]}>
          <Ionicons name="menu" size={22} color={c.textPrimary} />
          <Badge count={badges.unreadNotifications + badges.loudaUnread} />
        </Ripple>
      ) : !expanded && <View style={floating}>{dock}</View>}
      <Modal transparent visible={!!panel} animationType="fade" onRequestClose={close}>
        <Ripple accessibilityLabel="Dismiss" activeOpacity={1} onPress={close}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(2,6,23,0.38)' }]} />
        {expanded ? (
          <View style={floating}>
            <View style={[s.panel, surface, { maxHeight: height * 0.68 }]}>
              {snapTools && <View style={[s.row, { padding: 12, paddingBottom: 0 }]}>
                <Ripple style={[s.row, soft, s.shortcut]} onPress={() => { close(); setTimeout(snapTools.search, 350); }}>
                  <Ionicons name="search" size={16} color={c.primary} />
                  <Text style={[s.small, { color: c.textPrimary }]}>Search Snaps</Text>
                </Ripple>
                <Ripple accessibilityLabel="Refresh Snaps" style={[s.round, soft]} onPress={() => { close(); snapTools.refresh(); }}>
                  <Ionicons name="refresh" size={20} color={c.textPrimary} />
                </Ripple>
                <Ripple accessibilityLabel="Close menu" style={[s.round, soft]} onPress={close}>
                  <Ionicons name="close" size={20} color={c.textPrimary} />
                </Ripple>
              </View>}
              <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} showsVerticalScrollIndicator={false}>
                <View style={s.row}>
                  <Ripple style={[s.row, { flex: 1 }]} onPress={() => go('Profile', { username: user?.username })}>
                    {user?.profile_pic ? <Image style={s.round} source={{ uri: user.profile_pic }} /> :
                      <View style={[s.round, { backgroundColor: c.brand }]}><Text style={s.initial}>{user?.username[0]?.toUpperCase()}</Text></View>}
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={[s.name, { color: c.textPrimary }]}>{user?.fullname || 'You'}</Text>
                      <Text numberOfLines={1} style={{ fontSize: 12, color: c.textSecondary }}>@{user?.username}</Text>
                    </View>
                  </Ripple>
                  <Ripple accessibilityLabel="Notifications" style={[s.round, soft]} onPress={() => go('Activity')}>
                    <Ionicons name="notifications-outline" color={c.textPrimary} size={20} /><Badge count={badges.unreadNotifications} />
                  </Ripple>
                  <Ripple accessibilityLabel="Account Center" style={[s.round, soft]} onPress={() => go('AccountsCenter')}>
                    <Ionicons name="settings-outline" color={c.textPrimary} size={20} />
                  </Ripple>
                </View>
                <Ripple onPress={() => go('Search')} style={[s.row, soft, { paddingHorizontal: 14, height: 42, borderRadius: 24 }]}>
                  <Ionicons name="search" size={16} color={c.textSecondary} />
                  <Text style={[s.small, { color: c.textSecondary }]}>Search Textmob</Text>
                </Ripple>
                <View style={[s.row, { justifyContent: 'space-between' }]}>
                  <Text style={caption}>FEED</Text>
                  <Ripple hitSlop={8} onPress={() => go('Home', { preferences: Date.now() })}>
                    <Text style={[s.small, { color: c.textSecondary }]}>Preferences</Text>
                  </Ripple>
                </View>
                <FeedContext.Provider value={{ mode: feed.mode, change: mode => { feed.change(mode); go('Home'); } }}>
                  <FeedModes compact />
                </FeedContext.Provider>
                {snapTools && <Ripple style={[s.row, soft, { padding: 12, borderRadius: 18 }]} onPress={() => go('Chats')}>
                  <Ionicons name="chatbubble-ellipses-outline" size={18} color={c.primary} />
                  <Text style={[s.small, { color: c.textPrimary }]}>Messages</Text>
                  <Badge count={badges.loudaUnread} />
                </Ripple>}
                <Text style={caption}>EXPLORE</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {explore.map(([label, icon, name]) => (
                    <Ripple key={name} onPress={() => go(name)} style={s.tile}>
                      <Ionicons name={icon} size={21} color={c.textSecondary} />
                      <Text style={{ color: c.textPrimary, fontWeight: '600', fontSize: 11 }}>{label}</Text>
                      {name === 'Discussions' && <Badge count={badges.discussionsUnread} />}
                    </Ripple>
                  ))}
                </View>
                <Text style={caption}>CREATE</Text>
                <View style={s.row}>
                  {actions.map(([label, icon, name]) => (
                    <Ripple key={name} onPress={() => create(name)} style={[s.row, soft, s.shortcut]}>
                      <Ionicons name={icon} size={16} color={c.primary} />
                      <Text style={[s.small, { color: c.textPrimary }]}>{label}</Text>
                    </Ripple>
                  ))}
                </View>
              </ScrollView>
            </View>
            {!snapTools && dock}
          </View>
        ) : (
          <View style={[s.sheet, { backgroundColor: c.card, paddingBottom: Math.max(bottom, 24) }]}>
            <View style={[s.handle, { backgroundColor: c.border }]} />
            <Text style={[caption, { textAlign: 'center', marginVertical: 8 }]}>CREATE</Text>
            {actions.slice(0, LIVE_STREAMING_ENABLED ? 3 : 2).map(([label, icon, name, sub]) => (
              <Ripple key={name} onPress={() => create(name)} style={[s.row, soft, { borderRadius: 22, padding: 14 }]}>
                <View style={[s.round, { backgroundColor: '#4555F225' }]}><Ionicons name={icon} size={20} color={c.primary} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={[s.name, { color: c.textPrimary }]}>{label}</Text>
                  <Text style={{ fontSize: 12, color: c.textSecondary }}>{sub}</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={c.textSecondary} />
              </Ripple>
            ))}
            <Ripple onPress={close} style={{ padding: 12 }}><Text style={[s.name, { color: c.textSecondary, textAlign: 'center' }]}>Cancel</Text></Ripple>
          </View>
        )}
      </Modal>
    </>
  );
}

export default function MainTabs() {
  return (
      <Tab.Navigator screenOptions={{ headerShown: false }} tabBar={({state, navigation}) => state.routes[state.index].name === 'Snaps' ? null : <Dock route={state.routes[state.index].name} navigation={navigation} />}>
        <Tab.Screen name="Home" component={LazyHome} />
        <Tab.Screen name="Snaps" component={LazySnaps} />
        <Tab.Screen name="Menu" component={LazyMenu} />
      </Tab.Navigator>
  );
}

const s = StyleSheet.create({
  floating: { position: 'absolute', width: '100%', maxWidth: 448, alignSelf: 'center', paddingHorizontal: 12 },
  bar: { height: 64, flexDirection: 'row', borderWidth: 1, borderRadius: 26, alignItems: 'center', paddingHorizontal: 5,
    boxShadow: '0px 10px 26px rgba(15,23,42,0.17)' },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 62, gap: 2 },
  halo: { width: 36, height: 28, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  plus: { borderRadius: 34, borderWidth: 4, width: 64, height: 64, alignItems: 'center', justifyContent: 'center', boxShadow: '0px 6px 14px rgba(43,62,232,0.3)' },
  badge: { position: 'absolute', top: -3, right: -6, minWidth: 17, paddingHorizontal: 4, paddingVertical: 2, backgroundColor: '#ef4444', alignItems: 'center', borderRadius: 12 },
  panel: { borderRadius: 28, borderWidth: 1, overflow: 'hidden', marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  round: { width: 42, height: 42, borderRadius: 24, justifyContent: 'center', alignItems: 'center' },
  initial: { color: 'white', fontSize: 18, fontWeight: '800' },
  name: { fontWeight: '700', fontSize: 14 },
  small: { fontWeight: '600', fontSize: 12 },
  caption: { fontSize: 10, fontWeight: '800', letterSpacing: 1.5 },
  tile: { width: '25%', height: 60, alignItems: 'center', justifyContent: 'center', gap: 6 },
  shortcut: { flex: 1, height: 42, borderRadius: 16, justifyContent: 'center', gap: 5 },
  sheet: { position: 'absolute', bottom: 0, width: '100%', alignSelf: 'center', maxWidth: 560, padding: 16, gap: 8, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  handle: { width: 36, height: 4, borderRadius: 2, alignSelf: 'center' },
});
