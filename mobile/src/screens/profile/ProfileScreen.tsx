import { useShare } from '../../components/ShareSheet';
﻿import React, { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import {
  View, FlatList, StyleSheet,
  ActivityIndicator, Image, Linking,
  RefreshControl, Modal, TextInput,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { changeBlock } from '../../api/blocks';
import { getProfileAPI } from '../../api/auth';
import { getUserPostsAPI, Post, likeCount, commentCount } from '../../api/posts';
import PostCard from '../../components/PostCard';
import { posterUrlFor } from '../../utils/cloudinary';
import { friendAPI, followAPI, getFollowStatusAPI } from '../../api/users';
import { apiGet, apiPost, clearApiCache } from '../../api/client';
import { timeAgo, formatNumber } from '../../utils/format';

const DEFAULT_PIC = 'https://api.dicebear.com/10.x/adventurer-neutral/png?seed=textmob&backgroundColor=18181b';
const POST_PAGE_LIMIT = 24;

// Pages can overlap (server pagination isn't offset-stable) — React Native
// throws "two children with the same key" when an id repeats.
function dedupeById(list: any[]): any[] {
  const seen = new Set<string>();
  const out: any[] = [];
  for (const it of list) {
    const k = it == null || it.id == null ? '' : String(it.id);
    if (k) {
      if (seen.has(k)) continue;
      seen.add(k);
    }
    out.push(it);
  }
  return out;
}

function dedupeStrings(list: any[]): string[] {
  return [...new Set((list || []).filter(Boolean).map(String))];
}

const itemKey = (item: any, idx: number) =>
  String(item?.id ?? item?.username ?? item ?? idx);

type PostItemProps = { item: Post; navigation: any; s: any; colors: any };

// Module-level + memo: defining these inside the screen made every state
// change produce a brand-new component type, remounting all rows (and their
// images) — that is what triggered the VirtualizedList slow-update warning.
const PostGridItem = memo(function PostGridItem({ item, navigation, s, colors }: PostItemProps) {
  const mediaUrl = Array.isArray(item.media) && item.media.length ? item.media[0] : null;
  const isVideo = mediaUrl && /\.(mp4|webm|ogg)$/i.test(mediaUrl);
  return (
    <Ripple style={s.gridItem} onPress={() => item.type === 'snap' ? navigation.navigate('Snaps', { startSnapId: item.id }) : navigation.navigate('PostDetail', { postId: item.id })} activeOpacity={0.8}>
      {mediaUrl ? (
        <Image source={{ uri: isVideo ? posterUrlFor(mediaUrl) || undefined : mediaUrl }} style={s.gridImage} />
      ) : (
        <View style={[s.gridTextFallback, { backgroundColor: colors.card }]}>
          <Text style={[s.gridText, { color: colors.textSecondary }]} numberOfLines={4}>
            {item.text || '\u2014'}
          </Text>
        </View>
      )}
      <View style={s.gridOverlay}>
        <View style={s.gridOverlayRow}>
          <Ionicons name="heart" size={12} color="#fff" />
          <Text style={s.gridOverlayText}>{likeCount(item)}</Text>
        </View>
        <View style={s.gridOverlayRow}>
          <Ionicons name="chatbubble" size={11} color="#fff" />
          <Text style={s.gridOverlayText}>{commentCount(item)}</Text>
        </View>
      </View>
      {isVideo && <Ionicons name="play" size={16} color="#fff" style={s.gridPlayIcon} />}
    </Ripple>
  );
});

export default function ProfileScreen({ route, navigation }: { route: any; navigation: any }) {
  const { colors, isDark } = useTheme();
  const { username: currentUser } = useAuth();
  const targetUsername = route?.params?.username || currentUser || '';

  const [profile, setProfile] = useState<any>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [followStatus, setFollowStatus] = useState<string>('loading');
  const [followLoading, setFollowLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<string>('posts');
  const [options, setOptions] = useState<'menu' | 'report' | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const openShare = useShare();
  const share = () => {
    setOptions(null);
    const url = 'https://textmob.web.app/@' + encodeURIComponent(targetUsername);
    setTimeout(() => openShare({ title: '@' + targetUsername, url }), 350);
  };
  const moderate = async (block: boolean) => {
    if (!currentUser || busy) return;
    setBusy(true);
    const result = block
      ? await changeBlock(currentUser, targetUsername, 'block')
      : await apiPost('/report-content', { reporter: currentUser, target: targetUsername, type: 'profile', reason: 'user_report', details: details.trim() });
    setBusy(false);
    if (!result.ok) { Alert.alert('Couldn’t finish', result.error || 'Try again later.'); return; }
    setOptions(null);
    setDetails('');
    if (block) {
      clearApiCache();
      navigation.popTo('MainTabs', { screen: 'Home', params: { refresh: Date.now() } });
    } else Alert.alert('Report sent', 'Thanks for helping keep Textmob safe.');
  };
  const [bioExpanded, setBioExpanded] = useState(false);
  const [postPage, setPostPage] = useState(1);
  const [hasMorePosts, setHasMorePosts] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [connections, setConnections] = useState<string[]>([]);
  const [followingList, setFollowingList] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'grid' | 'feed'>('feed');
  const [gists, setGists] = useState<any[]>([]);
  useEffect(() => {
    let active = true;
    setGists([]);
    apiGet<any[]>('/api/discussions/my-rooms?username=' + encodeURIComponent(targetUsername))
      .then(res => { if (active && Array.isArray(res.data)) setGists(res.data); });
    return () => { active = false; };
  }, [targetUsername, refreshing]);
  const isLoadingRef = useRef(false);

  const isOwn = currentUser === targetUsername;
  const isOrg = (profile?.profile_type || '').toLowerCase() !== 'individual';
  const bio = profile?.biography || profile?.bio || '';
  const bioLong = bio.length > 120 || (bio.match(/\n/g) || []).length > 3;

  useEffect(() => {
    if (!targetUsername) { setLoading(false); setError('No user specified'); return; }
    loadProfile();
    loadFollowStatus();
  }, [targetUsername]);

  const loadProfile = async () => {
    setLoading(true);
    setError('');
    setPosts([]);
    setPostPage(1);
    setHasMorePosts(true);
    try {
      const [profileRes, postsRes] = await Promise.all([
        getProfileAPI(targetUsername, currentUser || undefined),
        getUserPostsAPI(targetUsername, 1, POST_PAGE_LIMIT, currentUser || undefined),
      ]);
      if (!profileRes.ok || !profileRes.data) throw new Error('Profile not found');
      const p = profileRes.data;
      setProfile(p);
      const fetchedIsOrg = (p.profile_type || '').toLowerCase() !== 'individual';
      setConnections(dedupeStrings(fetchedIsOrg ? (p.followers || []) : (p.friends || [])));
      setFollowingList(dedupeStrings(p.following || []));
      if (postsRes.ok && postsRes.data) {
        const list = dedupeById(normalizePosts(postsRes.data));
        setPosts(list);
        setHasMorePosts(list.length >= POST_PAGE_LIMIT);
      } else {
        setHasMorePosts(false);
      }
    } catch (e: any) {
      setError(e.message || 'Failed to load profile');
    }
    setLoading(false);
  };

  const normalizePosts = (arr: any[]) =>
    Array.isArray(arr) ? arr.map(p => p?.type ? p : { ...p, type: 'post' }) : [];

  const loadFollowStatus = async () => {
    if (!currentUser || currentUser === targetUsername) { setFollowStatus('none'); return; }
    try {
      const res = await getFollowStatusAPI(currentUser, targetUsername);
      if (res.ok && res.data) setFollowStatus(res.data.status || 'not_friended');
    } catch { setFollowStatus('not_friended'); }
  };

  const handleFollow = async () => {
    if (!currentUser) { Alert.alert('Sign in', 'Log in to follow users'); return; }
    if (followLoading) return;
    setFollowLoading(true);
    try {
      const remove = ['following', 'friended'].includes(followStatus);
      const res = await (isOrg ? followAPI : friendAPI)(targetUsername, currentUser, remove ? 'unfollow' : 'follow');
      if (!res.ok) throw Error();
      setFollowStatus(res.data?.status || (remove ? 'none' : isOrg ? 'following' : 'friended'));
      clearApiCache();
      setConnections(prev => remove ? prev.filter(u => u !== currentUser) : dedupeStrings([...prev, currentUser]));
    } catch { Alert.alert('Couldn’t update this connection', 'Please try again.'); }
    setFollowLoading(false);
  };

  const loadMorePosts = async () => {
    if (loadingMore || !hasMorePosts || isLoadingRef.current) return;
    isLoadingRef.current = true;
    setLoadingMore(true);
    try {
      const nextPage = postPage + 1;
      const res = await getUserPostsAPI(targetUsername, nextPage, POST_PAGE_LIMIT, currentUser || undefined);
      if (res.ok && res.data) {
        const batch = normalizePosts(res.data);
        if (batch.length === 0) {
          setHasMorePosts(false);
        } else {
          // Merge + dedupe: overlapping pages otherwise produced duplicate keys.
          setPosts(prev => dedupeById([...prev, ...batch]));
          setPostPage(nextPage);
          setHasMorePosts(batch.length >= POST_PAGE_LIMIT);
        }
      } else {
        setHasMorePosts(false);
      }
    } catch {
      setHasMorePosts(false);
    }
    setLoadingMore(false);
    isLoadingRef.current = false;
  };

  const onRefresh = async () => {
    clearApiCache();
    setRefreshing(true);
    isLoadingRef.current = true;
    setPosts([]);
    setPostPage(1);
    setHasMorePosts(true);
    try {
      const [profileRes, postsRes] = await Promise.all([
        getProfileAPI(targetUsername, currentUser || undefined),
        getUserPostsAPI(targetUsername, 1, POST_PAGE_LIMIT, currentUser || undefined),
      ]);
      if (profileRes.ok && profileRes.data) {
        const p = profileRes.data;
        setProfile(p);
        const fetchedIsOrg = (p.profile_type || '').toLowerCase() !== 'individual';
        setConnections(dedupeStrings((fetchedIsOrg ? p.followers : p.friends) || []));
        setFollowingList(dedupeStrings(p.following || []));
      }
      if (postsRes.ok && postsRes.data) {
        const list = dedupeById(normalizePosts(postsRes.data));
        setPosts(list);
        setHasMorePosts(list.length >= POST_PAGE_LIMIT);
      } else {
        setHasMorePosts(false);
      }
    } catch (e) { /* ignore */ }
    await loadFollowStatus();
    isLoadingRef.current = false;
    setRefreshing(false);
  };

  const pinned = profile?.pinned_post;
  const timeline = pinned?.id ? [pinned, ...posts.filter(p => String(p.id) !== String(pinned.id))] : posts;
  const media = timeline.filter(p => p.media?.length);
  const about = [['Bio', bio], ['Location', profile?.location], ['Email', profile?.contact_email],
    ['Phone', profile?.contact_phone], ['Website', profile?.website], ['Organisation', profile?.org_description],
    ['Joined', profile?.created_at && new Date(profile.created_at).toLocaleDateString()],
    ['Interests', Array.isArray(profile?.interests) && profile.interests.join(' · ')], ['Account', isOrg ? 'Organisation' : 'Individual']]
    .filter(([, value]) => !!value).map(([id, value]) => ({ id, value }));
  const tabs = [
    { id: 'posts', label: 'Posts', count: profile?.post_count ?? posts.length },
    { id: 'gists', label: 'Gists', count: gists.length },
    { id: 'media', label: 'Media', count: media.length },
    { id: 'about', label: 'About', count: 0 },
  ];
  const grid = activeTab === 'media' || (activeTab === 'posts' && viewMode === 'grid');
  const s = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const renderItem = ({ item }: { item: any }) => {
    if (activeTab === 'about') return <View style={{ padding: 16, gap: 6, backgroundColor: colors.card }}>
      <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{item.id}</Text>
      <Text selectable style={{ color: colors.textPrimary, fontWeight: '600' }}>{item.value}</Text>
    </View>;
    if (activeTab === 'gists') return <Ripple style={[s.userRow, { backgroundColor: colors.card }]}
      onPress={() => navigation.push('Discussions', { roomId: item.id })}>
      <Ionicons name="chatbubbles-outline" color={colors.primary} size={22} />
      <Text style={{ flex: 1, color: colors.textPrimary, fontWeight: '700' }}>{item.title || item.name}</Text>
      <Ionicons name="chevron-forward" color={colors.textSecondary} size={16} />
    </Ripple>;
    if (!grid && pinned?.id === item.id) return <View>
      <Text style={{ color: colors.textSecondary, fontWeight: '700', padding: 14 }}>Pinned post</Text>
      <PostCard post={item} />
    </View>;
    return grid ? <PostGridItem item={item} navigation={navigation} s={s} colors={colors} /> : <PostCard post={item} />;
  };

  if (loading) {
    return (
      <SafeAreaView style={[s.safe, { backgroundColor: colors.background }]}>
        <View style={s.skeletonCover} />
        <View style={s.skeletonBody}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12, marginBottom: 16 }}>
            <View style={[s.skeletonAvatar, { backgroundColor: isDark ? '#404040' : '#e5e7eb' }]} />
            <View style={[s.skeletonBtn, { backgroundColor: isDark ? '#404040' : '#e5e7eb' }]} />
          </View>
          <View style={{ gap: 6 }}>
            {[0, 1, 2].map(i => (
              <View key={i} style={{ height: 12, borderRadius: 6, backgroundColor: isDark ? '#404040' : '#e5e7eb', width: `${[40, 60, 30][i]}%` }} />
            ))}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={[s.safe, { backgroundColor: colors.background }]}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="alert-circle-outline" size={48} color="#ef4444" />
          <Text style={{ color: '#ef4444', fontSize: 15, marginTop: 8, marginBottom: 16 }}>{error}</Text>
          <Ripple onPress={() => navigation.goBack()} style={{ paddingHorizontal: 20, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.brand }}>
            <Text style={{ color: '#fff', fontWeight: '600', fontSize: 13 }}>Go back</Text>
          </Ripple>
        </View>
      </SafeAreaView>
    );
  }

  const displayedBio = bioExpanded || !bioLong ? bio : bio.slice(0, 120).trimEnd() + '...';

  const ListHeader = () => (
    <View>
      <View style={s.coverWrap}>
        {profile?.cover_photo ? (
          <Image source={{ uri: profile.cover_photo }} style={s.coverImage} />
        ) : (
          <Image source={{ uri: DEFAULT_PIC }} style={s.coverFallback} />
        )}
        <Ripple accessibilityLabel="Profile options" style={[s.backBtn, { left: 'auto', right: 16 }]} onPress={() => setOptions('menu')}>
          <Ionicons name="ellipsis-horizontal" size={20} color="#fff" />
        </Ripple>
        <Ripple style={s.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={18} color="#fff" />
        </Ripple>
      </View>

      <View style={s.profileSection}>
        <View style={s.avatarRow}>
          <Image source={{ uri: profile?.profile_pic || DEFAULT_PIC }} style={s.avatar} />
          <View style={s.actionBtns}>
            {isOwn ? (
              <Ripple style={s.editBtn} onPress={() => navigation.navigate('AccountsCenter', { tab: 'profile' })}>
                <Text style={[s.editBtnText, { color: colors.textPrimary }]}>Edit profile</Text>
              </Ripple>
            ) : currentUser ? (
              <>
                <Ripple
                  style={[s.followBtn, followStatus === 'following' ? s.followingBtn : null]}
                  onPress={handleFollow}
                  disabled={followLoading}
                >
                  <Text style={[s.followBtnText, followStatus === 'following' ? s.followingBtnText : null]}>
                    {followLoading ? 'Wait...' : followStatus === 'friended' ? 'Friends' : followStatus === 'following' ? 'Following' : isOrg ? 'Follow' : 'Add Friend'}
                  </Text>
                </Ripple>
                <Ripple style={s.msgBtn} onPress={() => navigation.navigate('Chats', { with: targetUsername })}>
                  <Text style={s.msgBtnText}>Message</Text>
                </Ripple>
              </>
            ) : (
              <>
                <Ripple style={s.followBtn} onPress={() => navigation.navigate('Login')}>
                  <Text style={s.followBtnText}>Log in</Text>
                </Ripple>
                <Ripple style={s.editBtn} onPress={() => navigation.navigate('Signup')}>
                  <Text style={[s.editBtnText, { color: colors.textPrimary }]}>Sign up</Text>
                </Ripple>
              </>
            )}
          </View>
        </View>

        <View style={s.nameRow}>
          <Text style={[s.fullname, { color: colors.textPrimary }]}>
            {profile?.fullname || targetUsername}
          </Text>
          {String(profile?.verified) === 'true' && (
            <View style={s.verifiedBadge}>
              <Ionicons name="checkmark" size={10} color="#fff" />
              <Text style={s.verifiedText}>Verified</Text>
            </View>
          )}
          {isOrg && (
            <View style={[s.orgBadge, { borderColor: colors.primary }]}>
              <Text style={[s.orgBadgeText, { color: colors.primary }]}>Organisation</Text>
            </View>
          )}
        </View>
        <Text style={[s.usernameText, { color: colors.textSecondary }]}>@{targetUsername}</Text>

        {bio ? (
          <View style={s.bioSection}>
            <Text style={[s.bio, { color: colors.textPrimary }]}>{displayedBio}</Text>
            {bioLong && (
              <Ripple onPress={() => setBioExpanded(!bioExpanded)}>
                <Text style={s.bioToggle}>{bioExpanded ? 'Show less' : 'Show more'}</Text>
              </Ripple>
            )}
          </View>
        ) : null}

        <View style={s.metaRow}>
          {profile?.location && (
            <View style={s.metaItem}>
              <Ionicons name="location-outline" size={12} color={colors.textSecondary} />
              <Text style={[s.metaText, { color: colors.textSecondary }]}>{profile.location}</Text>
            </View>
          )}
          {profile?.website && (
            <Ripple style={s.metaItem} onPress={() => Linking.openURL(/^https?:\/\//i.test(profile.website) ? profile.website : 'https://' + profile.website).catch(() => Alert.alert('Link unavailable'))}>
              <Ionicons name="link-outline" size={12} color={colors.primary} />
              <Text style={[s.metaText, { color: colors.primary }]}>{profile.website.replace(/^https?:\/\//, '')}</Text>
            </Ripple>
          )}
          {profile?.created_at && !isNaN(new Date(profile.created_at).getTime()) && (
            <View style={s.metaItem}>
              <Ionicons name="calendar-outline" size={12} color={colors.textSecondary} />
              <Text style={[s.metaText, { color: colors.textSecondary }]}>
                Joined {new Date(profile.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </Text>
            </View>
          )}
        </View>

        <View style={[s.statsRow, { borderBottomColor: colors.border }]}>
          <Ripple style={s.statItem} onPress={() => navigation.push('Connections', { username: targetUsername })}>
            <Text style={[s.statNumber, { color: colors.textPrimary }]}>{formatNumber(connections.length)}</Text>
            <Text style={[s.statLabel, { color: colors.textSecondary }]}>{isOrg ? 'Followers' : 'Friends'}</Text>
          </Ripple>
          <Ripple style={s.statItem} onPress={() => navigation.push('Connections', { username: targetUsername, tab: 'following' })}>
            <Text style={[s.statNumber, { color: colors.textPrimary }]}>{formatNumber(followingList.length)}</Text>
            <Text style={[s.statLabel, { color: colors.textSecondary }]}>Following</Text>
          </Ripple>
          <View style={s.statItem}>
            <Text style={[s.statNumber, { color: colors.textPrimary }]}>{formatNumber(profile?.post_count ?? posts.length)}</Text>
            <Text style={[s.statLabel, { color: colors.textSecondary }]}>Posts</Text>
          </View>
          <View style={s.statItem}>
            <Text style={[s.statNumber, { color: colors.textPrimary }]}>{formatNumber(profile?.total_likes ?? posts.reduce((s,p)=>s+likeCount(p as any),0))}</Text>
            <Text style={[s.statLabel, { color: colors.textSecondary }]}>Likes</Text>
          </View>
        </View>
      </View>

      <View style={[s.tabBar, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        {tabs.map(tab => (
          <Ripple key={tab.id} style={s.tab} onPress={() => setActiveTab(tab.id)}>
            <Text style={[s.tabLabel, { color: activeTab === tab.id ? colors.textPrimary : colors.textSecondary }]}>
              {tab.label}
            </Text>
            {tab.count > 0 && (
              <Text style={[s.tabCount, { color: activeTab === tab.id ? colors.primary : colors.textSecondary }]}>
                {formatNumber(tab.count)}
              </Text>
            )}
            {activeTab === tab.id && <View style={[s.tabIndicator, { backgroundColor: colors.brand }]} />}
          </Ripple>
        ))}
        {activeTab === 'posts' && (
          <Ripple
            style={{ paddingHorizontal: 8, justifyContent: 'center' }}
            onPress={() => setViewMode(v => v === 'grid' ? 'feed' : 'grid')}
          >
            <Ionicons name={viewMode === 'grid' ? 'list-outline' : 'grid-outline'} size={18} color={colors.textSecondary} />
          </Ripple>
        )}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: colors.background }]}>
      <Modal visible={!!options} transparent animationType="fade" onRequestClose={() => setOptions(null)}>
        <View style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: '#02061788' }}>
          <View style={{ padding: 20, borderRadius: 24, gap: 10, backgroundColor: colors.card }}>
            <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: '800' }}>@{targetUsername}</Text>
            {options === 'report' ? <>
              <TextInput multiline maxLength={1000} placeholder="What happened?" placeholderTextColor={colors.textSecondary}
                value={details} onChangeText={setDetails} style={{ color: colors.textPrimary, backgroundColor: colors.track, borderRadius: 14, padding: 12, fontSize: 16, minHeight: 96 }} />
              <Ripple disabled={busy || !details.trim()} onPress={() => moderate(false)} style={{ paddingVertical: 12 }}>
                <Text style={{ color: colors.primary, opacity: details.trim() ? 1 : 0.5 }}>Send report</Text>
              </Ripple>
            </> : <>
              <Ripple onPress={share} style={{ paddingVertical: 12 }}><Text style={{ color: colors.primary }}>Share profile</Text></Ripple>
              {!isOwn && <>
                <Ripple onPress={() => setOptions('report')} style={{ paddingVertical: 12 }}><Text style={{ color: colors.textPrimary }}>Report profile</Text></Ripple>
                <Ripple disabled={busy} onPress={() => Alert.alert('Block @' + targetUsername + '?', 'You can unblock this person in feed preferences.', [
                  { text: 'Cancel', style: 'cancel' }, { text: 'Block', style: 'destructive', onPress: () => moderate(true) },
                ])} style={{ paddingVertical: 12 }}><Text style={{ color: '#dc2626' }}>Block profile</Text></Ripple>
              </>}
            </>}
            <Ripple onPress={() => setOptions(null)} style={{ paddingVertical: 12 }}><Text style={{ color: colors.textSecondary }}>Cancel</Text></Ripple>
          </View>
        </View>
      </Modal>
      <FlatList
        key={`${activeTab}_${viewMode}`}
        data={(activeTab === 'posts' ? timeline : activeTab === 'gists' ? gists : activeTab === 'media' ? media : about) as any}
        numColumns={grid ? 3 : 1}
        keyExtractor={itemKey}
        renderItem={renderItem}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={9}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews
        ListHeaderComponent={ListHeader}
        columnWrapperStyle={grid ? s.gridRow : undefined}
        contentContainerStyle={s.gridContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        ListFooterComponent={activeTab === 'posts' || activeTab === 'media' ? (
          loadingMore ? (
            <View style={{ padding: 16, alignItems: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : hasMorePosts ? (
            <Ripple
              onPress={loadMorePosts}
              style={{ marginVertical: 20, alignSelf: 'center', paddingHorizontal: 28, paddingVertical: 10, borderRadius: 24, backgroundColor: isDark ? '#404040' : '#f3f4f6' }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textSecondary }}>Load more</Text>
            </Ripple>
          ) : null
        ) : null}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', paddingTop: 40, paddingBottom: 40 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>None yet</Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const makeStyles = (colors: any, isDark: boolean) => StyleSheet.create({
  safe: { flex: 1 },
  skeletonCover: { height: 144, backgroundColor: isDark ? '#303030' : '#f3f4f6' },
  skeletonBody: { padding: 16 },
  skeletonAvatar: { width: 80, height: 80, borderRadius: 40 },
  skeletonBtn: { width: 96, height: 32, borderRadius: 16, marginBottom: 16 },
  coverWrap: { height: 144, position: 'relative', backgroundColor: '#e5e7eb' },
  coverImage: { width: '100%', height: '100%', resizeMode: 'cover' as const },
  coverFallback: { width: '100%', height: '100%', opacity: 0.3 },
  backBtn: { position: 'absolute', top: 8, left: 12, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  profileSection: { paddingHorizontal: 16, marginTop: -40 },
  avatarRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 8 },
  avatar: { width: 80, height: 80, borderRadius: 40, borderWidth: 4, borderColor: isDark ? colors.card : '#fff', backgroundColor: colors.border },
  actionBtns: { flexDirection: 'row', gap: 6, marginBottom: 4 },
  editBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: isDark ? '#374151' : '#d1d5db' },
  editBtnText: { fontSize: 12, fontWeight: '700' },
  followBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, backgroundColor: '#2B3EE8' },
  followBtnText: { fontSize: 12, fontWeight: '700', color: '#fff' },
  followingBtn: { backgroundColor: isDark ? '#374151' : '#e5e7eb' },
  followingBtnText: { color: isDark ? '#d1d5db' : '#374151' },
  msgBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, backgroundColor: '#2B3EE8' },
  msgBtnText: { fontSize: 12, fontWeight: '700', color: '#fff' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  fullname: { fontSize: 20, fontWeight: '700' },
  verifiedBadge: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#2B3EE8', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8 },
  verifiedText: { fontSize: 9, fontWeight: '800', color: '#fff' },
  orgBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1 },
  orgBadgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  usernameText: { fontSize: 14, marginTop: 1, marginBottom: 8 },
  bioSection: { marginBottom: 12 },
  bio: { fontSize: 13, lineHeight: 18 },
  bioToggle: { fontSize: 12, fontWeight: '600', color: '#2B3EE8', marginTop: 4 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { fontSize: 12 },
  statsRow: { flexDirection: 'row', gap: 28, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 0 },
  statItem: { alignItems: 'center' },
  statNumber: { fontSize: 16, fontWeight: '700' },
  statLabel: { fontSize: 11, marginTop: 1 },
  tabBar: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 14, position: 'relative' },
  tabLabel: { fontSize: 13, fontWeight: '600' },
  tabCount: { fontSize: 11, fontWeight: '700' },
  tabIndicator: { position: 'absolute', bottom: 0, width: 32, height: 2.5, borderRadius: 2 },
  gridContent: { paddingBottom: 100 },
  gridRow: { gap: 1, marginBottom: 1 },
  gridItem: { flex: 1, aspectRatio: 1, position: 'relative', overflow: 'hidden' },
  gridImage: { width: '100%', height: '100%' },
  gridTextFallback: { flex: 1, padding: 6, justifyContent: 'center' },
  gridText: { fontSize: 10, lineHeight: 13 },
  gridOverlay: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', gap: 10, padding: 6, backgroundColor: 'rgba(0,0,0,0.4)', opacity: 0, justifyContent: 'center' },
  gridOverlayRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  gridOverlayText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  gridPlayIcon: { position: 'absolute', top: 6, right: 6 },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  userAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#2B3EE8', alignItems: 'center', justifyContent: 'center' },
  userName: { fontSize: 14, fontWeight: '600', flex: 1 },
  feedItem: { padding: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  feedThumb: { width: 56, height: 56, borderRadius: 8, overflow: 'hidden', backgroundColor: colors.border, justifyContent: 'center' },
  feedThumbImg: { width: '100%', height: '100%' },
  feedText: { fontSize: 13, lineHeight: 17 },
  feedMeta: { fontSize: 10, fontWeight: '500' },
});
