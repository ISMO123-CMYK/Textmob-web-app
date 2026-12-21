import React, { useState, useEffect } from 'react';
import {
  View, FlatList, StyleSheet,
  ActivityIndicator, Image,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { followAPI, friendAPI, getFollowStatusAPI, getSuggestionsFeedAPI } from '../../api/users';
import { apiGet, clearApiCache } from '../../api/client';
import { getProfileAPI } from '../../api/auth';
import { imageUrl } from '../../utils/cloudinary';

function people(list: any) {
  if (!Array.isArray(list)) return [];
  const entries = list.map(u => typeof u === 'string' ? { username: u } : u).filter(u => u?.username);
  return Array.from(new Map(entries.map(u => [u.username, u])).values());
}

export default function ConnectionsScreen({ route, navigation }: { route: any; navigation: any }) {
  const { colors, isDark } = useTheme();
  const { username } = useAuth();
  const targetUser = route?.params?.username || username;

  const [activeTab, setActiveTab] = useState<'followers' | 'following' | 'discover'>('followers');
  const [followers, setFollowers] = useState<any[]>([]);
  const [following, setFollowing] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [individual, setIndividual] = useState(false);
  const [connected, setConnected] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setActiveTab(route.params?.tab === 'following' ? 'following' : route.params?.tab === 'discover' ? 'discover' : 'followers');
    setLoading(true);
    setFailed(false);
    async function load() {
      const [profile, suggested, mine] = await Promise.all([
        getProfileAPI(targetUser, username || undefined),
        getSuggestionsFeedAPI(username || ''),
        username && targetUser !== username ? getProfileAPI(username) : null,
      ]);
      if (!active) return;
      const p = profile.data;
      if (!p) { setFailed(true); setLoading(false); return; }
      const personal = p.profile_type?.toLowerCase() === 'individual';
      const audience = people(personal ? p.friends : p.followers);
      const followed = people(p.following);
      const discover = people(suggested.data);
      const names = [...new Set([...audience, ...followed, ...discover].map(u => u.username))].slice(0, 100);
      const result = names.length ? await apiGet<any[]>('/get-profiles?usernames=' + encodeURIComponent(names.join(','))) : null;
      if (!active) return;
      const profiles = new Map(people(result?.data).map(u => [u.username, u]));
      const resolve = (u: any) => ({ ...u, ...profiles.get(u.username) });
      setIndividual(personal);
      setFollowers(audience.map(resolve));
      setFollowing(followed.map(resolve));
      setSuggestions(discover.map(resolve));
      const viewer = mine ? mine.data : p;
      setConnected([...people(viewer?.following), ...people(viewer?.friends)].map(u => u.username));
      setLoading(false);
    }
    load().catch(() => { if (active) { setLoading(false); setFailed(true); } });
    return () => { active = false; };
  }, [targetUser, username, retry, route.params?.tab]);

  async function toggleFollow(person: any) {
    if (!username || busy) return;
    const name = person.username;
    setBusy(name);
    try {
      const status = await getFollowStatusAPI(username, name);
      if (!status.ok || !status.data) throw Error();
      const friend = (status.data.profileType || person.profile_type) === 'individual';
      const remove = ['following', 'friended'].includes(status.data.status);
      const result = await (friend ? friendAPI : followAPI)(name, username, remove ? 'unfollow' : 'follow');
      if (!result.ok) throw Error();
      clearApiCache();
      setConnected(prev => remove ? prev.filter(u => u !== name) : [...prev, name]);
      if (targetUser === username) {
        const update = (list: any[]) => remove ? list.filter(u => u.username !== name) : people([...list, person]);
        if (friend && individual) setFollowers(update);
        if (!friend) setFollowing(update);
      }
    } catch {
      Alert.alert('Couldn’t update this connection', 'Try again in a moment.');
    } finally { setBusy(''); }
  }

  const renderUser = (user: any, showFollow = true) => {
    const isFollowing = connected.includes(user.username);
    const friend = user.profile_type === 'individual';
    return (
      <Ripple accessibilityRole="link" style={s.userRow} onPress={() => navigation.navigate('Profile', { username: user.username })}>
        {!!user.profile_pic ? <Image source={{ uri: imageUrl(user.profile_pic, 128) || user.profile_pic }} style={s.avatar} /> :
          <View style={[s.avatar, { backgroundColor: colors.track, alignItems: 'center', justifyContent: 'center' }]}>
            <Text style={{ color: colors.primary, fontWeight: '800' }}>{user.username[0].toUpperCase()}</Text>
          </View>}
        <View style={{ flex: 1 }}>
          <Text style={[s.userName, { color: colors.textPrimary }]}>{user.fullname || user.username} {String(user.verified) === 'true' && <Ionicons color={colors.primary} name="checkmark-circle" size={14} />}</Text>
          <Text style={[s.userHandle, { color: colors.textSecondary }]}>@{user.username}</Text>
        </View>
        {showFollow && username !== user.username && (
          <Ripple
            style={[s.followBtn, { backgroundColor: isFollowing ? (isDark ? '#404040' : '#f3f4f6') : '#2B3EE8' }]}
            disabled={!!busy} onPress={() => toggleFollow(user)}
          >
            <Text style={[s.followText, { color: isFollowing ? colors.textSecondary : '#fff' }]}>
              {busy === user.username ? '…' : friend ? (isFollowing ? 'Friends' : 'Add Friend') : isFollowing ? 'Following' : 'Follow'}
            </Text>
          </Ripple>
        )}
      </Ripple>
    );
  };

  const s = makeStyles(colors, isDark);
  const tabs = [
    { key: 'followers' as const, label: individual ? 'Friends' : 'Followers', count: followers.length },
    { key: 'following' as const, label: 'Following', count: following.length },
    { key: 'discover' as const, label: 'Discover', count: suggestions.length },
  ];
  const list = activeTab === 'followers' ? followers : activeTab === 'following' ? following : suggestions;

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: colors.background }]}>
      <View style={[s.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ripple onPress={() => navigation.goBack()} style={s.backBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Ripple>
        <Text style={[s.headerTitle, { color: colors.textPrimary }]}>Connections</Text>
        <View style={{ width: 40 }} />
      </View>

      {/* Tabs matching web centered underline design */}
      <View style={[s.tabBar, { borderBottomColor: colors.border }]}>
        {tabs.map(t => (
          <Ripple key={t.key} accessibilityLabel={t.label} accessibilityState={{ selected: activeTab === t.key }} style={s.tab} onPress={() => setActiveTab(t.key)}>
            <Text style={[s.tabText, { color: activeTab === t.key ? '#2B3EE8' : colors.textSecondary }]}>
              {t.label} <Text style={{ fontSize: 10, opacity: 0.6 }}>{t.count}</Text>
            </Text>
            {activeTab === t.key && <View style={s.activeIndicator} />}
          </Ripple>
        ))}
      </View>

      {loading ? (
        <View style={s.loadingWrap}><ActivityIndicator size="large" color={colors.primary} /></View>
      ) : failed ? (
        <Ripple style={s.emptyState} onPress={() => setRetry(n => n + 1)}>
          <Text style={{ color: colors.primary }}>Couldn’t load connections. Tap to retry.</Text>
        </Ripple>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(item, i) => item.username || String(i)}
          renderItem={({ item }) => renderUser(item)}
          contentContainerStyle={s.listContent}
          ListEmptyComponent={
            <View style={s.emptyState}>
              <Ionicons name="people-outline" size={36} color={colors.textSecondary} />
              <Text style={[s.emptyLabel, { color: colors.textSecondary }]}>{activeTab === 'discover' ? 'No suggestions yet' : activeTab === 'following' ? 'Not following anyone yet' : individual ? 'No friends yet' : 'No followers yet'}</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const makeStyles = (colors: any, isDark: boolean) => StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '800', flex: 1, marginLeft: 4 },
  tabBar: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 12, position: 'relative' },
  activeIndicator: { position: 'absolute', bottom: 0, left: '25%', right: '25%', height: 2.5, backgroundColor: '#2B3EE8', borderRadius: 2 },
  tabText: { fontSize: 13, fontWeight: '700' },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: { paddingHorizontal: 16, paddingBottom: 100, paddingTop: 8 },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, marginBottom: 4 },
  avatar: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border },
  userName: { fontSize: 13, fontWeight: '700' },
  userHandle: { fontSize: 11 },
  followBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20 },
  followText: { fontSize: 12, fontWeight: '700' },
  emptyState: { alignItems: 'center', paddingTop: 80 },
  emptyLabel: { fontSize: 14, marginTop: 8 },
});
