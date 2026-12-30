import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, FlatList, StyleSheet,
  TextInput, Image, ActivityIndicator,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { searchSuggestAPI, followAPI, friendAPI, UserProfile } from '../../api/users';
import { Post } from '../../api/posts';
import { apiGet, clearApiCache } from '../../api/client';
import { storage, KEYS } from '../../utils/storage';
import { useNavigation } from '@react-navigation/native';
import PostResults, { normalizeResult } from '../../components/PostResults';
import { imageUrl } from '../../utils/cloudinary';

const DEFAULT_PIC = 'https://api.dicebear.com/10.x/adventurer-neutral/png?seed=textmob&backgroundColor=18181b';


function useDebounce(value: string, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <Text>{text}</Text>;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return <Text>{text}</Text>;
  return (
    <Text>
      {text.slice(0, idx)}
      <Text style={{ fontWeight: '700', color: '#2B3EE8' }}>{text.slice(idx, idx + query.length)}</Text>
      {text.slice(idx + query.length)}
    </Text>
  );
}

export default function SearchScreen({ route }: { route?: { params?: { focusInput?: boolean; initialQuery?: string; q?: string; query?: string } } }) {
  const { colors, isDark } = useTheme();
  const { username } = useAuth();
  const historyKey = 'search_history:' + username;
  const [searchFailed, setSearchFailed] = useState(false);
  const navigation = useNavigation<any>();

  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [postsResults, setPostsResults] = useState<Post[]>([]);
  const [discussionsResults, setDiscussionsResults] = useState<any[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [searched, setSearched] = useState(false);
  const [loadingResults, setLoadingResults] = useState(false);
  const [activeTab, setActiveTab] = useState<'people' | 'posts' | 'discussions'>('people');
  const [history, setHistory] = useState<string[]>([]);

  const inputRef = useRef<TextInput>(null);
  const debouncedQuery = useDebounce(query, 260);

  // Load search history
  useEffect(() => {
    let active = true;
    setHistory([]);
    storage.getStore(historyKey).then(raw => {
      if (active && raw) try { setHistory(JSON.parse(raw)); } catch (e) { /* ignore */ }
    });
    return () => { active = false; };
  }, [historyKey]);

  const saveHistory = useCallback((q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setHistory(prev => {
      const next = [trimmed, ...prev.filter(h => h !== trimmed)].slice(0, 20);
      storage.setStore(historyKey, JSON.stringify(next));
      return next;
    });
  }, [historyKey]);

  const removeHistory = useCallback((q: string) => {
    setHistory(prev => {
      const next = prev.filter(h => h !== q);
      storage.setStore(historyKey, JSON.stringify(next));
      return next;
    });
  }, [historyKey]);

  const clearHistory = useCallback(() => {
    setHistory([]);
    storage.setStore(historyKey, '[]');
  }, [historyKey]);

  const requestNumber = useRef(0);
  // Execute search
  const doSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    const request = ++requestNumber.current;
    saveHistory(trimmed);
    setSearched(true);
    setShowDropdown(false);
    setLoadingResults(true);
    setSearchFailed(false);
    setSearchResults([]);
    setPostsResults([]);
    setDiscussionsResults([]);
    setActiveTab('people');
    try {
      const res = await apiGet(`/general/search?query=${encodeURIComponent(trimmed)}&currentUsername=${encodeURIComponent(username || '')}`);
      if (request !== requestNumber.current) return;
      if (res.ok && Array.isArray(res.data)) {
        const data = Array.isArray(res.data) ? res.data : [];
        const users = data.filter((r: any) => r.type === 'user');
        const posts = data.filter((r: any) => r.type === 'post' || r.type === 'snap' || r.type === 'event' || r.type === 'live' || r.type === 'live_ended');
        const discussions = data.filter((r: any) => r.type === 'discussion');
        setSearchResults(users);
        setPostsResults(posts.map(normalizeResult));
        setDiscussionsResults(discussions);
        setActiveTab(users.length ? 'people' : discussions.length ? 'discussions' : 'posts');
      } else setSearchFailed(true);
    } catch {
      if (request !== requestNumber.current) return;
      setSearchFailed(true);
    }
    setLoadingResults(false);
  }, [username, saveHistory]);

  // Hashtag / mention taps deep-link here with an initial query
  const initialQuery = route?.params?.initialQuery || route?.params?.q || route?.params?.query;
  useEffect(() => {
    if (!initialQuery) return;
    setQuery(initialQuery);
    doSearch(initialQuery);
  }, [route?.params]);

  // Keyboard navigation for dropdown
  const handleKeyDown = useCallback((key: string) => {
    const items = suggestions.slice(0, 8);
    if (key === 'ArrowDown') {
      setSelectedIndex(prev => Math.min(prev + 1, items.length - 1));
    } else if (key === 'ArrowUp') {
      setSelectedIndex(prev => Math.max(prev - 1, -1));
    } else if (key === 'Enter' && selectedIndex >= 0 && items[selectedIndex]) {
      const item = items[selectedIndex];
      if (item.username && !item.query) {
        navigation.navigate('Profile', { username: item.username });
      } else {
        setQuery(item.query || item.text || '');
        doSearch(item.query || item.text || '');
      }
    } else if (key === 'Escape') {
      setShowDropdown(false);
      inputRef.current?.blur();
    }
  }, [suggestions, selectedIndex, navigation, doSearch]);

  // Fetch suggestions (dropdown) on debounced query change
  useEffect(() => {
    let active = true;
    if (searched || query !== debouncedQuery || !debouncedQuery.trim()) {
      setSuggestions([]);
      setShowDropdown(false);
      setLoadingSuggestions(false);
      return;
    }
    setLoadingSuggestions(true);
    searchSuggestAPI(debouncedQuery, username || undefined).then(r => {
      if (!active) return;
      if (r.ok && r.data) {
        const arr = Array.isArray(r.data) ? r.data : [];
        setSuggestions(arr);
        setShowDropdown(arr.length > 0);
      }
      setLoadingSuggestions(false);
    }).catch(() => { if (active) setLoadingSuggestions(false); });
    return () => { active = false; };
  }, [debouncedQuery, username, query, searched]);

  const handleRelationChange = async (targetUsername: string, action: string, profileType?: string) => {
    if (!username) { Alert.alert('Sign in', 'Log in to follow users'); return; }
    try {
      const isOrg = (profileType || '').toLowerCase() === 'organisation';
      const endpoint = isOrg ? followAPI : friendAPI;
      const result = await endpoint(targetUsername, username, action);
      if (!result.ok) { Alert.alert('Connection was not updated', result.error || 'Try again later.'); return; }
      clearApiCache();
      setSearchResults(prev => prev.map(item => {
        if (item.type === 'user' && item.username === targetUsername) {
          let nextRelation = 'not_friended';
          if (isOrg) {
            nextRelation = action === 'follow' ? 'following' : 'not_following';
          } else {
            nextRelation = action === 'friend' ? 'friended' : 'not_friended';
          }
          return { ...item, relation: nextRelation };
        }
        return item;
      }));
    } catch (err) {
      console.error('Relation change error:', err);
    }
  };

  const getSuggestionType = (item: any) => {
    if (item.username && !item.query) return 'user';
    if (item.query?.startsWith('#') || item.text?.startsWith('#')) return 'hashtag';
    if (item.query?.startsWith('@') || item.text?.startsWith('@')) return 'mention';
    return 'topic';
  };

  const renderSuggestion = ({ item, index }: { item: any; index: number }) => {
    const type = getSuggestionType(item);
    const isUser = type === 'user';
    const iconName = isUser ? 'person-outline' : type === 'hashtag' ? 'pricetag-outline' : type === 'mention' ? 'at-outline' : 'search-outline';
    const iconColor = isUser ? '#2B3EE8' : type === 'hashtag' ? '#7c3aed' : type === 'mention' ? '#059669' : '#d97706';
    return (
      <Ripple accessibilityRole="link"
        style={[s.suggestRow, index === selectedIndex && { backgroundColor: isDark ? 'rgba(59,130,246,0.15)' : '#eff6ff' }]}
        onPress={() => {
          if (isUser) {
            inputRef.current?.blur();
            navigation.navigate('Profile', { username: item.username });
          } else {
            setQuery(item.query || item.text || '');
            doSearch(item.query || item.text || '');
          }
        }}
      >
        {isUser && item.profile_pic ? (
          <Image source={{ uri: imageUrl(item.profile_pic, 128) }} style={s.suggestAvatar} />
        ) : (
          <View style={[s.suggestIconWrap, { backgroundColor: iconColor + '20' }]}>
            <Ionicons name={iconName} size={16} color={iconColor} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={[s.suggestName, { color: colors.textPrimary }]}>
            {isUser ? `@${item.username}` : (item.query || item.text)}
          </Text>
          {item.fullname && <Text style={[s.suggestFull, { color: colors.textSecondary }]}>{item.fullname}</Text>}
        </View>
        <Ripple
          onPress={() => {
            const val = isUser ? `@${item.username}` : (item.query || item.text || '');
            setQuery(val);
          }}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="arrow-forward" size={14} color={colors.textSecondary} />
        </Ripple>
      </Ripple>
    );
  };

  const renderUser = ({ item }: { item: any }) => {
    const isOwn = item.username === username;
    const isOrg = (item.profile_type || '').toLowerCase() === 'organisation';
    const isConnected = item.relation === 'following' || item.relation === 'friended';
    const buttonText = isOrg ? (isConnected ? 'Following' : 'Follow') : (isConnected ? 'Friends' : 'Add Friend');
    const actionName = isOrg ? (isConnected ? 'unfollow' : 'follow') : (isConnected ? 'unfriend' : 'friend');
    return (
      <Ripple accessibilityRole="link" style={s.userRow} onPress={() => navigation.navigate('Profile', { username: item.username })}>
        <Image source={{ uri: imageUrl(item.profile_pic, 128) || DEFAULT_PIC }} style={s.userAvatar} />
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={[s.userName, { color: colors.textPrimary }]} numberOfLines={1}>
              <HighlightMatch text={item.fullname || item.username} query={query} />
            </Text>
            {isOrg && <Text style={{ fontSize: 9, fontWeight: '800', color: '#2B3EE8', borderWidth: 1, borderColor: '#bfdbfe', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 }}>ORG</Text>}
          </View>
          <Text style={[s.userHandle, { color: colors.textSecondary }]}>
            <HighlightMatch text={`@${item.username}`} query={query} />
          </Text>
          {item.biography ? (
            <Text style={[s.userBio, { color: colors.textSecondary }]} numberOfLines={1}>{item.biography}</Text>
          ) : null}
        </View>
        {!isOwn && (
          <Ripple
            style={[s.followBtn, { backgroundColor: isConnected ? (isDark ? '#404040' : '#e5e7eb') : '#2B3EE8' }]}
            onPress={() => handleRelationChange(item.username, actionName, item.profile_type)}
          >
            <Text style={[s.followText, { color: isConnected ? colors.textSecondary : '#fff' }]}>
              {buttonText}
            </Text>
          </Ripple>
        )}
      </Ripple>
    );
  };

  const renderDiscussion = ({ item }: { item: any }) => (
    <Ripple accessibilityRole="link" style={s.userRow} onPress={() => navigation.navigate('Discussions', { roomId: item.id })}>
      <View style={s.discussionHash}>
        <Text style={s.discussionHashText}>#</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.userName, { color: colors.textPrimary }]} numberOfLines={1}>
          <HighlightMatch text={item.title || 'Untitled discussion'} query={query} />
        </Text>
        <Text style={[s.userHandle, { color: colors.textSecondary }]} numberOfLines={1}>
          @{item.host_username} · {item.participant_count || 0} members
        </Text>
      </View>
      {item.status === 'live' ? (
        <View style={s.liveTag}><Text style={s.liveTagText}>LIVE</Text></View>
      ) : (
        <Text style={[s.discussionCat, { color: colors.textSecondary }]}>{item.category || 'discussion'}</Text>
      )}
    </Ripple>
  );

  const s = makeStyles(colors, isDark);
  const showExplore = !searched && !query.trim();

  return (
    <SafeAreaView edges={['top']} style={[s.safe, { backgroundColor: colors.background }]}>
      <View style={[s.headerBar, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ripple onPress={() => navigation.goBack()} style={s.backBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Ripple>
        <Text style={[s.headerTitle, { color: colors.textPrimary }]}>Search</Text>
      </View>

      {/* Search bar wrapper matching web design */}
      <View style={s.searchContainer}>
        <View style={[s.searchBar, { backgroundColor: isDark ? '#303030' : '#f3f4f6', borderColor: colors.border }]}>
          <Ionicons name="search" size={18} color={colors.textSecondary} />
          <TextInput
            autoFocus={route?.params?.focusInput === true}
            ref={inputRef}
            style={[s.searchInput, { color: colors.textPrimary }]}
            placeholder="Search people, posts, topics…"
            placeholderTextColor={colors.textSecondary}
            value={query}
            onChangeText={value => { requestNumber.current++; setLoadingResults(false); setSearched(false); setQuery(value); }}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 200)}
            onSubmitEditing={() => doSearch(query)}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            onKeyPress={({ nativeEvent }) => handleKeyDown(nativeEvent.key)}
          />
          {query.length > 0 && (
            <Ripple onPress={() => { requestNumber.current++; setLoadingResults(false); setQuery(''); setSearchResults([]); setPostsResults([]); setDiscussionsResults([]); setSearched(false); setShowDropdown(false); }}>
              <Ionicons name="close" size={18} color={colors.textSecondary} />
            </Ripple>
          )}
        </View>
      </View>

      {/* Dropdown suggestions */}
      {showDropdown && (
        <View style={[s.dropdown, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {loadingSuggestions ? (
            <View style={{ padding: 12, gap: 8 }}>
              {[1, 2, 3].map(i => (
                <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: isDark ? '#404040' : '#e5e7eb' }} />
                  <View style={{ flex: 1, height: 12, borderRadius: 6, backgroundColor: isDark ? '#404040' : '#e5e7eb' }} />
                </View>
              ))}
            </View>
          ) : (
            <FlatList
              data={suggestions.slice(0, 8)}
              renderItem={renderSuggestion}
              keyExtractor={(_: any, i: number) => String(i)}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={5}
            />
          )}
        </View>
      )}

      {/* Content */}
      {searched ? (
        <>
          {/* Result tabs */}
          <View style={[s.tabBar, { borderBottomColor: colors.border }]}>
            <Ripple style={[s.tab, activeTab === 'people' && { borderBottomColor: '#2B3EE8', borderBottomWidth: 2 }]} onPress={() => setActiveTab('people')}>
              <Text style={[s.tabText, { color: activeTab === 'people' ? '#2B3EE8' : colors.textSecondary }]}>People ({searchResults.length})</Text>
            </Ripple>
            <Ripple style={[s.tab, activeTab === 'posts' && { borderBottomColor: '#2B3EE8', borderBottomWidth: 2 }]} onPress={() => setActiveTab('posts')}>
              <Text style={[s.tabText, { color: activeTab === 'posts' ? '#2B3EE8' : colors.textSecondary }]}>Posts ({postsResults.length})</Text>
            </Ripple>
            <Ripple style={[s.tab, activeTab === 'discussions' && { borderBottomColor: '#2B3EE8', borderBottomWidth: 2 }]} onPress={() => setActiveTab('discussions')}>
              <Text style={[s.tabText, { color: activeTab === 'discussions' ? '#2B3EE8' : colors.textSecondary }]}>Discussions ({discussionsResults.length})</Text>
            </Ripple>
          </View>
          {loadingResults ? (
            <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
          ) : searchFailed ? (
            <View style={{ alignItems: 'center', marginTop: 40 }}>
              <Text style={{ color: colors.textPrimary }}>Search is unavailable right now</Text>
              <Ripple style={{ padding: 14 }} onPress={() => doSearch(query)}>
                <Text style={{ color: colors.primary }}>Try again</Text>
              </Ripple>
            </View>
          ) : activeTab === 'people' ? (
            <FlatList
              data={searchResults}
              renderItem={renderUser}
              keyExtractor={(item) => item.username}
              contentContainerStyle={s.listContent}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={7}
              removeClippedSubviews
              ListEmptyComponent={
                <View style={s.emptyState}>
                  <Ionicons name="search-outline" size={40} color={colors.textSecondary} />
                  <Text style={[s.emptyLabel, { color: colors.textSecondary }]}>No users found</Text>
                </View>
              }
            />
          ) : activeTab === 'discussions' ? (
            <FlatList
              data={discussionsResults}
              renderItem={renderDiscussion}
              keyExtractor={(item: any) => String(item.id)}
              contentContainerStyle={s.listContent}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={7}
              removeClippedSubviews
              ListEmptyComponent={
                <View style={s.emptyState}>
                  <Ionicons name="chatbubbles-outline" size={40} color={colors.textSecondary} />
                  <Text style={[s.emptyLabel, { color: colors.textSecondary }]}>No discussions found</Text>
                </View>
              }
            />
          ) : (
            <PostResults posts={postsResults} style={s.listContent}
              empty={
                <View style={s.emptyState}>
                  <Ionicons name="document-text-outline" size={40} color={colors.textSecondary} />
                  <Text style={[s.emptyLabel, { color: colors.textSecondary }]}>No posts found</Text>
                </View>
              }
            />
          )}
        </>
      ) : focused && history.length > 0 && !query.trim() ? (
        /* Search history as pill chips */
        <View style={s.listContent}>
          <View style={s.historyHeader}>
            <Text style={[s.historyTitle, { color: colors.textSecondary }]}>Recent</Text>
            <Ripple onPress={clearHistory}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: '#2B3EE8' }}>Clear all</Text>
            </Ripple>
          </View>
          <View style={s.historyPills}>
            {history.map((h, i) => (
              <View key={i} style={[s.pillRow, { backgroundColor: isDark ? '#303030' : '#f3f4f6' }]}>
                <Ripple style={s.pillTouch} onPress={() => { setQuery(h); doSearch(h); }}>
                  <Text style={[s.pillText, { color: colors.textPrimary }]} numberOfLines={1}>{h}</Text>
                  <Ionicons name="arrow-forward" size={12} color={colors.textSecondary} />
                </Ripple>
                <Ripple onPress={() => removeHistory(h)} style={s.pillRemove}>
                  <Ionicons name="close" size={12} color={colors.textSecondary} />
                </Ripple>
              </View>
            ))}
          </View>
        </View>
      ) : showExplore ? (
        /* Explore — discussions promo */
        <View style={s.listContent}>
          <View style={s.promoCard}>
            <View style={s.promoIcon}>
              <Ionicons name="chatbubbles" size={20} color="#fff" />
            </View>
            <Text style={[s.promoTitle, { color: colors.textPrimary }]}>Looking for discussions?</Text>
            <Text style={[s.promoSub, { color: colors.textSecondary }]}>
              Jump into live rooms, community chats and topic debates.
            </Text>
            <Ripple style={s.promoBtn} onPress={() => navigation.navigate('Discussions')}>
              <Text style={s.promoBtnText}>Go to Discussions</Text>
            </Ripple>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const makeStyles = (colors: any, isDark: boolean) => StyleSheet.create({
  safe: { flex: 1 },
  headerBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 56, borderBottomWidth: StyleSheet.hairlineWidth },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  headerTitle: { fontSize: 18, fontWeight: '800' },
  searchContainer: { paddingHorizontal: 16, paddingVertical: 8 },
  searchBar: {
    flexDirection: 'row', alignItems: 'center', borderRadius: 16,
    borderWidth: 1, paddingHorizontal: 12, height: 46, gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center' },
  dropdown: {
    marginHorizontal: 16, borderRadius: 16, borderWidth: 1, maxHeight: 320,
    elevation: 8, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 12,
  },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  suggestAvatar: { width: 32, height: 32, borderRadius: 16 },
  suggestIconWrap: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  suggestName: { fontSize: 13, fontWeight: '600' },
  suggestFull: { fontSize: 11 },
  tabBar: { flexDirection: 'row', paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { paddingVertical: 10, paddingHorizontal: 4, marginRight: 20 },
  tabText: { fontSize: 14, fontWeight: '600' },
  listContent: { paddingHorizontal: 16, paddingBottom: 100 },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  userAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.border },
  userName: { fontSize: 15, fontWeight: '700' },
  userHandle: { fontSize: 13, marginTop: 1 },
  userBio: { fontSize: 12, marginTop: 2 },
  discussionHash: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  discussionHashText: { fontSize: 18, fontWeight: '800', color: colors.textSecondary },
  discussionCat: { fontSize: 10, fontWeight: '600' },
  liveTag: { backgroundColor: '#eff6ff', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  liveTagText: { fontSize: 10, fontWeight: '800', color: '#2B3EE8' },
  followBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20 },
  followText: { fontSize: 12, fontWeight: '700' },
  historyHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16, marginBottom: 8 },
  historyTitle: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  historyPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  pillRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, overflow: 'hidden' },
  pillTouch: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 14, paddingVertical: 8 },
  pillText: { fontSize: 13, fontWeight: '600', maxWidth: 160 },
  pillRemove: { paddingHorizontal: 8, paddingVertical: 8 },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  historyText: { flex: 1, fontSize: 14 },
  promoCard: { borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: isDark ? 'rgba(37,99,235,0.08)' : '#eff6ff', padding: 20, marginTop: 8, alignItems: 'flex-start' },
  promoIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#2B3EE8', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  promoTitle: { fontSize: 15, fontWeight: '800' },
  promoSub: { fontSize: 13, lineHeight: 19, marginTop: 6 },
  promoBtn: { marginTop: 14, backgroundColor: '#2B3EE8', paddingHorizontal: 18, paddingVertical: 11, borderRadius: 14 },
  promoBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  emptyState: { alignItems: 'center', paddingTop: 60 },
  emptyLabel: { fontSize: 14, marginTop: 8 },
  postRow: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  postText: { fontSize: 14, lineHeight: 20 },
  postMeta: { fontSize: 12 },
});
