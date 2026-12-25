import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View, FlatList, StyleSheet,
  ActivityIndicator, TextInput, Image,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/build/MaterialCommunityIcons';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { getPostAPI, addCommentAPI, deleteCommentAPI, getPostReactionsAPI, reactPostAPI, votePollAPI, Post, Comment } from '../../api/posts';
import { searchUsersAPI, UserProfile } from '../../api/users';
import { getProfileAPI } from '../../api/auth';
import useProfileCache from '../../hooks/useProfileCache';
import { useKeyboardPad } from '../../hooks/useKeyboardPad';
import PostCard, { PostHeaderRow } from '../../components/PostCard';
import SafeHTML from '../../components/SafeHTML';
import StickerComment from '../../components/StickerComment';
import StickerPicker from '../../components/StickerPicker';
import { makeStickerText, parseStickerText, withSticker } from '../../utils/stickerUtils';
import { timeAgo } from '../../utils/format';
import { imageUrl } from '../../utils/cloudinary';
import { apiGet, clearApiCache } from '../../api/client';

const DEFAULT_PIC = 'https://api.dicebear.com/10.x/adventurer-neutral/png?seed=textmob&backgroundColor=18181b';

function flattenComments(comments: any[], parentId?: string): Comment[] {
  if (!Array.isArray(comments)) return [];
  return comments.flatMap(c => {
    const id = String(c.id);
    return [{ ...c, id, created_at: c.created_at || c.timestamp, parentId: parentId || c.parentId, replies: undefined },
      ...flattenComments(c.replies, id)];
  });
}

function CommentRow({ item, colors, borderColor, onPress, onReply, onDelete, replyToId, setReplyToId, replyText, setReplyText, handleSubmitReply, username, postUsername }: {
  item: Comment; colors: any; borderColor: string; onPress: (u: string) => void;
  onReply: (id: string, name: string) => void; onDelete: (id: string) => void;
  replyToId: string | null; setReplyToId: (id: string | null) => void;
  replyText: string; setReplyText: (t: string) => void;
  handleSubmitReply: (parentId: string) => void;
  username: string | null; postUsername: string | undefined;
}) {
  const profile = useProfileCache(item.username);
  const isReplying = replyToId === item.id;
  return (
    <View>
      <Ripple accessibilityRole="link" style={[styles.commentRow, { borderBottomColor: borderColor }]} onPress={() => onPress(item.username)}>
        <Image source={{ uri: imageUrl(profile?.profile_pic, 128) || DEFAULT_PIC }} style={[styles.commentAvatar, { backgroundColor: colors.border }]} />
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={[styles.commentUser, { color: colors.textPrimary }]}>{profile?.fullname || item.username}</Text>
            <Text style={[styles.commentTime, { color: colors.textSecondary }]}>{timeAgo(item.created_at || '')}</Text>
          </View>
          <StickerComment text={item.text} style={[styles.commentText, { color: colors.textSecondary }]} />
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 4 }}>
            <Ripple onPress={() => onReply(item.id, item.username)}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.primary }}>Reply</Text>
            </Ripple>
            {(username === item.username || username === postUsername) && (
              <Ripple onPress={() => onDelete(item.id)}>
                <Text style={{ fontSize: 11, fontWeight: '600', color: '#ef4444' }}>Delete</Text>
              </Ripple>
            )}
          </View>
        </View>
      </Ripple>
      {isReplying && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingBottom: 8, paddingLeft: 54 }}>
          <TextInput
            style={{ flex: 1, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 8, fontSize: 13, backgroundColor: colors.border, color: colors.textPrimary }}
            placeholder={`Reply to @${item.username}...`}
            placeholderTextColor={colors.textSecondary}
            value={replyText}
            onChangeText={setReplyText}
            onSubmitEditing={() => handleSubmitReply(item.id)}
            returnKeyType="send"
            autoFocus
          />
          {replyText.trim().length > 0 && (
            <Ripple onPress={() => handleSubmitReply(item.id)}>
              <Ionicons name="send" size={16} color={colors.primary} />
            </Ripple>
          )}
        </View>
      )}
    </View>
  );
}
const MemoCommentRow = React.memo(CommentRow);

export default function PostDetailScreen({ route, navigation }: { route: any; navigation: any }) {
  const { colors, isDark } = useTheme();
  const { username } = useAuth();
  const { socket, on, off } = useSocket();
  const insets = useSafeAreaInsets();
  const postId = route.params?.postId || route.params?.id;

  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [following, setFollowing] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const submitting = useRef(false);
  useEffect(() => {
    let alive = true;
    if (username) apiGet<string[]>('/get-user-following?username=' + encodeURIComponent(username))
      .then(res => { if (alive && Array.isArray(res.data)) setFollowing(res.data); });
    return () => { alive = false; };
  }, [username]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [mentionResults, setMentionResults] = useState<UserProfile[]>([]);
  const [showMentions, setShowMentions] = useState(false);
  const [reactionsOpenFor, setReactionsOpenFor] = useState<string | number | null>(null);
  const [reactionCounts, setReactionCounts] = useState<Record<string, { counts: Record<string, number>; userReaction: string | null }>>({});
  const [group, setGroup] = useState<any>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [replyToName, setReplyToName] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [commentModalOpen, setCommentModalOpen] = useState(false);
  const [stickerUrl, setStickerUrl] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);
  const { containerRef, keyboardPad } = useKeyboardPad();

  useEffect(() => {
    const p = route.params || {};
    if (!p.focusReply) return;
    if (!p.replyToCommentId) {
      setReplyToId(null);
      setReplyToName(null);
      setCommentModalOpen(true);
      return;
    }
    setReplyToId(String(p.replyToCommentId));
    setReplyToName(p.replyToUser ? String(p.replyToUser) : null);
    const t = setTimeout(() => inputRef.current?.focus(), 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.focusReply]);

  useEffect(() => {
    if (!postId) { setLoading(false); return; }
    setLoading(true);
    setError('');
    getPostAPI(postId).then(r => {
      if (r.ok && r.data) {
        const p = r.data;
        setPost(p);
        setComments(flattenComments(p.comments || []));
        if (p.type?.startsWith('group-post-')) {
          const groupId = p.type.replace('group-post-', '');
          apiGet(`/groups/${groupId}/light?username=${username || ''}`).then(gr => {
            if (gr.ok) setGroup(gr.data);
            else if (gr.status === 403) setAccessDenied(true);
          });
        }
      } else {
        setError('Post not found');
      }
      setLoading(false);
    }).catch(() => { setError('Failed to load post'); setLoading(false); });
  }, [postId, username]);

  useEffect(() => {
    const handler = (e: any) => {
      if (e?.postId === postId) {
        const newC: Comment = { id: e.id || Date.now().toString(), username: e.username, text: e.text, created_at: e.created_at || new Date().toISOString() };
        setComments(prev => prev.some(c => String(c.id) === String(newC.id)) ? prev : [...prev, newC]);
      }
    };
    on('new-comment', handler);
    return () => off('new-comment', handler);
  }, [postId, on, off]);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const atMatch = commentText.match(/@(\w*)$/);
    if (atMatch && atMatch[1].length >= 1) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        searchUsersAPI(atMatch[1], 6).then(r => {
          if (r.ok && r.data) { setMentionResults(r.data); setShowMentions(true); }
        });
      }, 300);
    } else {
      setShowMentions(false);
    }
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [commentText]);

  const selectMention = useCallback((user: UserProfile) => {
    const match = commentText.match(/@(\w*)$/);
    if (match) {
      const before = commentText.slice(0, commentText.length - match[0].length);
      setCommentText(before + `@${user.username} `);
    }
    setShowMentions(false);
    inputRef.current?.focus();
  }, [commentText]);

  // The API only acknowledges writes. Reload its generated IDs so replies
  // and deletes target the persisted comment, including nested replies.
  const syncComments = useCallback(async () => {
    clearApiCache();
    const fresh = await getPostAPI(postId);
    if (fresh.ok && fresh.data) {
      setPost(fresh.data);
      setComments(flattenComments(fresh.data.comments || []));
    }
  }, [postId]);

  const submitComment = useCallback(async (payload: string, parentId?: string) => {
    if (!username || !payload || !post || submitting.current) return;
    submitting.current = true;
    try {
      const res = await addCommentAPI(postId, username, payload, parentId);
      if (!res.ok) { Alert.alert('Couldn’t send your reply', res.error || 'Please try again.'); return; }
      if (parentId) setExpanded(prev => ({ ...prev, [parentId]: true }));
      setReplyToId(null);
      setReplyToName(null);
      setCommentModalOpen(false);
      setShowMentions(false);
      setStickerUrl(null);
      setReplyText(prev => prev.trim() === payload ? '' : prev);
      setCommentText(prev => withSticker(prev, stickerUrl) === payload ? '' : prev);
      await syncComments();
    } finally { submitting.current = false; }
  }, [username, post, postId, stickerUrl, syncComments]);

  const handleComment = useCallback((parentId?: string) =>
    submitComment(withSticker(commentText, stickerUrl), parentId), [submitComment, commentText, stickerUrl]);
  const handleReplySubmit = useCallback((parentId: string) =>
    submitComment(replyText.trim(), parentId), [submitComment, replyText]);
  const handleDeleteComment = useCallback(async (commentId: string) => {
    if (!username || !post) return;
    const result = await deleteCommentAPI(postId, commentId, username);
    if (result.ok) await syncComments();
    else Alert.alert('Couldn’t delete comment', result.error);
  }, [username, post, postId, syncComments]);

  // PostCard fires likePostAPI itself — calling it here too sent /like-post
  // twice per tap and the toggle endpoint undid the first request.
  const handleLike = useCallback(() => {
    if (!username) return;
    setPost(prev => prev ? { ...prev, likes: prev.likes?.includes(username) ? prev.likes.filter(u => u !== username) : [...(prev.likes || []), username] } : prev);
  }, [username]);

  const handleReact = useCallback((pid: string | number, reaction: string, etext: string) => {
    if (!username) return;
    reactPostAPI(String(pid), username, reaction, etext).then(res => {
      if (res.ok && res.data?.reactions) {
        const counts: Record<string, number> = {};
        let ur: string | null = null;
        res.data.reactions.forEach((r: any) => {
          counts[r.reaction] = (counts[r.reaction] || 0) + 1;
          if (r.username === username) ur = r.reaction;
        });
        setReactionCounts(c => ({ ...c, [String(pid)]: { counts, userReaction: ur } }));
      }
    });
  }, [username]);

  const handlePollVote = useCallback((pid: string | number, optionId: string | number) => {
    if (!username) return;
    setPost(prev => prev ? {
      ...prev,
      options: prev.options?.map(o => {
        const votes = (o.votes || []).filter(v => v !== username);
        if (o.id === optionId) votes.push(username);
        return { ...o, votes };
      }),
    } : prev);
    votePollAPI(String(pid), optionId, username).catch(() => {});
  }, [username]);

  const navigateToProfile = useCallback((u: string) => {
    navigation.navigate('Profile', { username: u });
  }, [navigation]);

  const handleModalComment = useCallback(() => { void syncComments(); }, [syncComments]);

  const renderHeader = useCallback(() => (
    <PostCard
      post={post!}
      hideHeader
      showViewButton={false}
      showCommentInput
      commentModalOpen={commentModalOpen}
      onCommentModalChange={setCommentModalOpen}
      onComment={handleModalComment}
      reactionCounts={reactionCounts}
      onReact={handleReact}
      onVotePoll={handlePollVote}
      onLike={handleLike}
    />
  ), [post, reactionCounts, handleReact, handlePollVote, handleLike, commentModalOpen, handleModalComment]);

  const visibleComments = useMemo(() => {
    const replies = new Map<string, Comment[]>();
    const ids = new Set(comments.map(c => c.id));
    for (const c of comments) {
      const key = c.parentId && ids.has(c.parentId) ? c.parentId : '';
      if (!replies.has(key)) replies.set(key, []);
      replies.get(key)!.push(c);
    }
    const rows: { item: Comment; depth: number; count: number; open: boolean }[] = [];
    const seen = new Set<string>();
    const add = (id: string, depth: number) => {
      for (const item of replies.get(id) || []) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const children = replies.get(item.id) || [];
        const open = expanded[item.id] ?? children.some(r => following.includes(r.username) || r.id === replyToId);
        rows.push({ item, depth, count: children.length, open });
        if (open) add(item.id, depth + 1);
      }
    };
    add('', 0);
    return rows;
  }, [comments, expanded, following, replyToId]);

  const handleReplyPress = useCallback((id: string, name: string) => {
    setReplyToId(id);
    setReplyToName(name);
  }, []);

  const renderComment = ({ item: row }: { item: typeof visibleComments[number] }) => (
    <View style={{ paddingLeft: Math.min(3, row.depth) * 22 }}>
      <MemoCommentRow item={row.item} colors={colors} borderColor={colors.border} onPress={navigateToProfile}
        onReply={handleReplyPress} onDelete={handleDeleteComment} replyToId={replyToId}
        setReplyToId={setReplyToId} replyText={replyText} setReplyText={setReplyText}
        handleSubmitReply={handleReplySubmit} username={username} postUsername={post?.username} />
      {row.count > 0 && <Ripple style={{ paddingLeft: 54, paddingVertical: 10 }}
        onPress={() => setExpanded(p => ({ ...p, [row.item.id]: !row.open }))}>
        <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>
          {row.open ? 'Hide replies' : row.count === 1 ? 'View 1 reply' : 'View ' + row.count + ' replies'}
        </Text>
      </Ripple>}
    </View>
  );

  const keyExtractor = useCallback((row: typeof visibleComments[number]) => row.item.id, []);

  const isEmpty = useCallback(() => (
    <Text style={[styles.noComments, { color: colors.textSecondary }]}>No comments yet. Be the first!</Text>
  ), [colors.textSecondary]);

  if (loading) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Ripple onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
          </Ripple>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Post</Text>
        </View>
        <View style={styles.loadingWrap}><ActivityIndicator size="large" color={colors.primary} /></View>
      </SafeAreaView>
    );
  }

  if (error || !post) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Ripple onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
          </Ripple>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Post</Text>
        </View>
        <View style={styles.loadingWrap}>
          <Text style={{ color: colors.textSecondary }}>{error || 'Post not found'}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (accessDenied) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Ripple onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
          </Ripple>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Post</Text>
        </View>
        <View style={styles.loadingWrap}>
          <Ionicons name="lock-closed" size={32} color={colors.textSecondary} />
          <Text style={{ color: colors.textSecondary, marginTop: 8 }}>Access denied</Text>
        </View>
      </SafeAreaView>
    );
  }

  const sendVisible = commentText.trim().length > 0 || !!stickerUrl;

  return (
    <>
    <SafeAreaView
      ref={containerRef}
      style={[
        styles.safe,
        { backgroundColor: colors.background },
        // Android 15 / edge-to-edge: keyboard overlays instead of resizing.
        keyboardPad > 0 ? { paddingBottom: keyboardPad } : null,
      ]}
    >
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ripple onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Ripple>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Post</Text>
        <View style={{ width: 40 }} />
      </View>

      {/* Sticky post header — stays pinned directly under the app header */}
      <View style={[styles.stickyPostHeader, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <PostHeaderRow post={post} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          data={visibleComments}
          keyExtractor={keyExtractor}
          ListHeaderComponent={renderHeader}
          renderItem={renderComment}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={isEmpty}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews
          extraData={replyToId}
        />

        <View style={[styles.bottomInput, { backgroundColor: colors.card, borderTopColor: colors.border, paddingBottom: insets.bottom + 10 }]}>
        {username ? (
          replyToId ? (
          <View style={{ flex: 1, position: 'relative' }}>
            {replyToName && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, paddingBottom: 4 }}>
                <Ionicons name="return-down-forward" size={14} color={colors.primary} />
                <Text style={{ fontSize: 11, color: colors.primary, fontWeight: '600' }}>Replying to @{replyToName}</Text>
                <Ripple onPress={() => { setReplyToId(null); setReplyToName(null); }}>
                  <Ionicons name="close-circle" size={14} color={colors.textSecondary} />
                </Ripple>
              </View>
            )}
            <View style={styles.inputRow}>
              <Ripple onPress={() => setShowStickerPicker(true)} style={{ padding: 8 }}>
                <MaterialCommunityIcons name="sticker" size={20} color={colors.textSecondary} />
              </Ripple>
              <TextInput
                ref={inputRef}
                style={[styles.input, { backgroundColor: isDark ? '#303030' : '#f3f4f6', color: colors.textPrimary, flex: 1 }]}
                placeholder="Write a reply..."
                placeholderTextColor={colors.textSecondary}
                value={commentText}
                onChangeText={setCommentText}
                onSubmitEditing={() => handleComment(replyToId || undefined)}
                returnKeyType="send"
              />
              {sendVisible && (
                <Ripple onPress={() => handleComment(replyToId || undefined)} style={styles.sendBtn}>
                  <Ionicons name="send" size={18} color={colors.primary} />
                </Ripple>
              )}
            </View>
            {stickerUrl ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingTop: 6 }}>
                <Image source={{ uri: stickerUrl }} style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: isDark ? '#0f172a' : '#e5e7eb' }} resizeMode="cover" />
                <Ripple onPress={() => setStickerUrl(null)}>
                  <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                </Ripple>
              </View>
            ) : null}
            {showMentions && mentionResults.length > 0 && (
              <View style={[styles.mentionDropdown, { backgroundColor: colors.card, borderColor: colors.border }]}>
                {mentionResults.slice(0, 4).map(user => (
                  <Ripple key={user.username} style={styles.mentionRow} onPress={() => selectMention(user)}>
                    <Image source={{ uri: imageUrl(user.profile_pic, 128) || DEFAULT_PIC }} style={{ width: 24, height: 24, borderRadius: 12 }} />
                    <Text style={[styles.mentionName, { color: colors.textPrimary }]}>@{user.username}</Text>
                  </Ripple>
                ))}
              </View>
            )}
          </View>
          ) : (
          <Ripple style={[styles.fakeInput, { backgroundColor: isDark ? '#303030' : '#f3f4f6' }]} onPress={() => setCommentModalOpen(true)}>
            <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.textSecondary} />
            <Text style={{ color: colors.textSecondary, fontSize: 14 }}>Write a comment...</Text>
          </Ripple>
          )
        ) : (
          <Ripple style={[styles.guestInput, { backgroundColor: isDark ? '#303030' : '#f3f4f6' }]} onPress={() => Alert.alert('Sign in', 'Log in to comment')}>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}><Text style={{ fontWeight: '700', color: colors.primary }}>Log in</Text> to leave a comment</Text>
          </Ripple>
        )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
    <StickerPicker
      visible={showStickerPicker}
      onSelect={(url) => { setStickerUrl(url); setShowStickerPicker(false); }}
      onClose={() => setShowStickerPicker(false)}
    />
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', height: 52, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  stickyPostHeader: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '700', flex: 1 },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: { paddingBottom: 100 },
  commentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  commentAvatar: { width: 32, height: 32, borderRadius: 16 },
  commentUser: { fontSize: 13, fontWeight: '700' },
  commentTime: { fontSize: 10 },
  commentText: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  noComments: { textAlign: 'center', padding: 40, fontSize: 13 },
  bottomInput: { padding: 10, borderTopWidth: StyleSheet.hairlineWidth },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, fontSize: 14 },
  fakeInput: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12 },
  sendBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  mentionDropdown: { position: 'absolute', bottom: '100%', left: 0, right: 0, borderRadius: 12, borderWidth: 1, marginBottom: 4, overflow: 'hidden' },
  mentionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10 },
  mentionName: { fontSize: 13, fontWeight: '600' },
  guestInput: { borderRadius: 22, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center' },
});
