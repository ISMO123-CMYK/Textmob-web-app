import { appendMedia } from '../../utils/media';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View, FlatList, StyleSheet, ScrollView,
  ActivityIndicator, Dimensions, Image, Modal, Animated,
  TextInput, RefreshControl,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { FeedHeader } from '../../components/FeedChrome';
import { Ripple } from '../../components/Ripple';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { SnapVideoPlayer } from './SnapVideoPlayer';
import Svg, { Defs, LinearGradient, Stop, Rect } from 'react-native-svg';
import { Dock } from '../../navigation/MainTabs';
import { postShare, useShare, Sharing } from '../../components/ShareSheet';
import { SnapOptions } from './SnapOptions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import { getFeedPostsAPI, likePostAPI, reactPostAPI, addCommentAPI, getSnapsFeedAPI, Post } from '../../api/posts';
import { getSnapAPI } from '../../api/snaps';
import { getFollowStatusAPI, followAPI, friendAPI } from '../../api/users';
import { CATEGORIES } from '../../data/categories';
import * as ImagePicker from 'expo-image-picker';
import { apiGet, apiPost, uploadFile, API_BASE_URL } from '../../api/client';
import GiftCoinsModal from '../../components/GiftCoinsModal';
import StickerComment from '../../components/StickerComment';
import StickerPicker from '../../components/StickerPicker';
import { withSticker } from '../../utils/stickerUtils';
import { InAppCamera } from '../../louda/components/InAppCamera';
import MentionAutocomplete from '../../components/MentionAutocomplete';
import useProfileCache from '../../hooks/useProfileCache';
import { ParticleBurst } from '../../utils/animations';
import { timeAgo } from '../../utils/format';
import { getSeenParam, markSeen } from '../../utils/seen';
import { imageUrl, posterUrlFor } from '../../utils/cloudinary';

const VIDEO_RE = /\.(mp4|webm|mov|ogg)$/i;

// Grid/thumbnail source: the cover frame for a video, otherwise the smallest
// stored JPEG variant that still covers a half-width cell.
function snapThumb(uri: string | undefined): string {
  if (!uri) return '';
  if (VIDEO_RE.test(uri)) return posterUrlFor(uri) || uri;
  return imageUrl(uri, 360);
}

const SCREEN_HEIGHT = Dimensions.get('window').height || 800;
const EMOJIS = ['❤️', '😂', '🔥', '👍', '😍', '😢', '😡', '🎉', '🙏', '💀', '🤣', '😭', '🥰', '😘', '😎', '🤩', '💯', '✨', '🫡', '🫶'];
const DEFAULT_PIC = 'https://api.dicebear.com/10.x/adventurer-neutral/png?seed=textmob&backgroundColor=18181b';
const AVATAR_COLORS = ['#2B3EE8', '#7c3aed', '#db2777', '#d97706', '#059669', '#0891b2', '#dc2626'];

function avatarColor(username: string): string {
  let h = 0;
  for (let i = 0; i < (username || '').length; i++) h = (h * 31 + username.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function SnapVideoPreview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, p => { p.loop = true; p.muted = true; p.play(); });
  return (
    <VideoView player={player} style={styles.createVideo} contentFit="contain" nativeControls />
  );
}

function SnapFollowButton({ targetUsername, currentUsername }: { targetUsername: string; currentUsername: string | null }) {
  const [status, setStatus] = useState('loading');
  const [profileType, setProfileType] = useState('individual');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!targetUsername || !currentUsername || targetUsername === currentUsername) {
      setStatus('none');
      return;
    }
    let active = true;
    setStatus('loading');
    getFollowStatusAPI(currentUsername, targetUsername)
      .then(res => {
        if (active && !res.ok) setStatus('not_friended');
        if (res.ok && res.data && active) {
          setStatus(res.data.status || 'not_friended');
          setProfileType((res.data.profileType || 'individual').toLowerCase());
        }
      })
      .catch(() => active && setStatus('not_friended'));
    return () => { active = false; };
  }, [targetUsername, currentUsername]);

  if (!targetUsername || !currentUsername || targetUsername === currentUsername) return null;
  if (status === 'friended' || status === 'following') return null;

  async function handleToggle() {
    if (submitting || status === 'loading') return;
    setSubmitting(true);
    try {
      const isOrg = profileType !== 'individual';
      const action = isOrg ? 'follow' : 'friend';
      const api = isOrg ? followAPI : friendAPI;
      const res = await api(targetUsername, currentUsername!, action);
      if (res.ok && res.data) {
        setStatus(res.data.status);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  }

  const label = status === 'not_following' ? 'Follow' : 'Add Friend';

  return (
    <Ripple
      onPress={handleToggle}
      disabled={submitting || status === 'loading'}
      accessibilityLabel={status === 'loading' ? 'Checking follow status' : label}
      style={styles.followChip}
    >
      {submitting || status === 'loading' ? <ActivityIndicator size="small" color="#fff" /> :
        <Text style={styles.followChipText}>{label}</Text>}
    </Ripple>
  );
}

function SnapText({ text, expanded, onToggle }: { text: string; expanded: boolean; onToggle: () => void }) {
  const LIMIT = 150;
  const long = text.length > LIMIT;
  const display = !expanded && long ? text.slice(0, LIMIT) + '...' : text;
  return (
    <>
      <Text style={styles.snapText}>{display}</Text>
      {long && <Ripple onPress={onToggle}><Text style={styles.seeMore}>{expanded ? 'Show less' : 'See more'}</Text></Ripple>}
    </>
  );
}

async function readSaved(username: string | null) {
  const ids = JSON.parse(await AsyncStorage.getItem('textmob_saved_posts:' + username) || '[]');
  return new Set<string>(Array.isArray(ids) ? ids.map(String) : []);
}

const SnapItemView = React.memo(function SnapItemView({ item, isActive, username, containerHeight, muted, expanded, onLike, onToggleText, onOpenComments, onOpenReactions, onOpenGift, onToggleMute, onShare, onSignal, blocked }: {
  blocked: boolean; onSignal: (id: Post['id'], type: 'report' | 'not_interested') => void;
  item: Post; isActive: boolean; username: string | null; containerHeight: number;
  muted: boolean; expanded: boolean;
  onLike: (id: string | number, wasLiked: boolean) => void; onToggleText: (id: string | number) => void;
  onOpenComments: (id: string | number) => void;
  onOpenReactions: (id: string | number) => void;
  onOpenGift: (item: Post) => void; onToggleMute: () => void; onShare: (item: Post) => void;
}) {
  const [likeAnim, setLikeAnim] = useState(false);
  const [showParticles, setShowParticles] = useState(false);
  const likeScale = useRef(new Animated.Value(1)).current;
  const profile = useProfileCache(item.username);
  const navigation = useNavigation<any>();
  const [options, setOptions] = useState(false);
  const mediaUrl = item.video || item.media?.[0] || '';
  const isVideo = !!item.video || VIDEO_RE.test(mediaUrl.split(/[?#]/)[0]);
  const poster = isVideo ? posterUrlFor(mediaUrl) : imageUrl(mediaUrl, 1000);
  const name = profile?.fullname || item.fullname || item.username;
  const avatar = item.profile_pic || (profile?.profile_pic?.includes('dicebear.com') ? undefined : profile?.profile_pic);
  const openProfile = () => navigation.navigate('Profile', { username: item.username });
  const initials = (name || '?').slice(0, 2).toUpperCase();
  const picture = avatar ? <Image source={{ uri: imageUrl(avatar, 128) }} style={styles.miniAvatarImgBorder} /> :
    <View style={[styles.miniAvatar, { backgroundColor: avatarColor(item.username) }]}><Text style={styles.miniAvatarText}>{initials}</Text></View>;
  const liked = item.likes?.includes(username || '');
  const [isSaved, setIsSaved] = useState(false);

  useEffect(() => {
    if (!isActive) { setOptions(false); return; }
    let alive = true;
    readSaved(username).then(ids => { if (alive) setIsSaved(ids.has(String(item.id))); }).catch(() => {});
    return () => { alive = false; };
  }, [item.id, isActive, username]);

  const toggleSaved = async () => {
    try {
      const ids = await readSaved(username);
      const id = String(item.id);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      await AsyncStorage.setItem('textmob_saved_posts:' + username, JSON.stringify([...ids]));
      setIsSaved(ids.has(id));
    } catch { Alert.alert('Could not update saved snaps.'); }
  };
  const gift = username !== item.username ? () => onOpenGift(item) : undefined;
  const short = containerHeight < 470;

  return (
    <View style={[styles.snapContainer, { height: containerHeight }]}>
      {isActive && isVideo ? (
        <SnapVideoPlayer mediaUrl={mediaUrl} isActive={!options && !blocked} isMuted={muted} onToggleMute={onToggleMute} onDoubleTap={() => { if (!liked) onLike(item.id, !!liked); setLikeAnim(true); setTimeout(() => setLikeAnim(false), 600); }} />
      ) : mediaUrl ? (
        <Image
          source={poster ? { uri: poster } : undefined}
          style={styles.snapVideo}
        />
      ) : (
        <View style={[styles.snapTextFallback, { backgroundColor: '#111' }]}>
          <Text style={styles.snapFallbackText}>{item.text}</Text>
        </View>
      )}

      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { bottom: isVideo ? 46 : 0 }]}>
        <Svg width="100%" height="100%">
          <Defs><LinearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity={0.6} />
            <Stop offset="0.28" stopColor="#000" stopOpacity={0} />
            <Stop offset="0.56" stopColor="#000" stopOpacity={0} />
            <Stop offset="1" stopColor="#000" stopOpacity={0.85} />
          </LinearGradient></Defs>
          <Rect width="100%" height="100%" fill="url(#shade)" />
        </Svg>
      </View>
      <View style={styles.authorRow}>
        <Ripple accessibilityLabel={'View @' + item.username} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5 }} onPress={openProfile}>
          {picture}
          <Text style={[styles.snapFullname, { flexShrink: 1 }]} numberOfLines={1}>{name}</Text>
          {(item.verified || profile?.verified) && <Ionicons name="checkmark-circle" color="#619bff" size={16} />}
          {!!item.created_at && <Text style={styles.snapUsername}>· {timeAgo(item.created_at)}</Text>}
        </Ripple>
        <SnapFollowButton targetUsername={item.username} currentUsername={username} />
        <Ripple accessibilityLabel="Snap options" hitSlop={5} onPress={() => setOptions(true)} style={[styles.control, { backgroundColor: '#0006', borderRadius: 22 }]}>
          <Ionicons name="ellipsis-horizontal" size={19} color="#fff" />
        </Ripple>
      </View>

      {/* Double-tap heart feedback next to action button */}
      {likeAnim && (
        <View style={styles.likeAnimFloat} pointerEvents="none">
          <Ionicons name="heart" size={32} color="#ef4444" />
        </View>
      )}

      {/* Right side actions */}
      <View style={[styles.rightActions, { bottom: isVideo ? 52 : 16, gap: short ? 2 : 10 }]}>
        <Ripple accessibilityLabel={liked ? 'Unlike' : 'Like'} style={styles.actionBtn} onPress={() => {
          Animated.sequence([
            Animated.spring(likeScale, { toValue: 0.8, useNativeDriver: true, friction: 4, tension: 300 }),
            Animated.spring(likeScale, { toValue: 1, useNativeDriver: true, friction: 3, tension: 200 }),
          ]).start();
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          setShowParticles(true);
          setTimeout(() => setShowParticles(false), 600);
          onLike(item.id, !!liked);
        }}>
          <Animated.View style={{ transform: [{ scale: likeScale }] }}>
            <Ionicons name={liked ? 'heart' : 'heart-outline'} size={28} color={liked ? '#ef4444' : '#fff'} />
          </Animated.View>
          {showParticles && <ParticleBurst color="#ef4444" size={5} count={10} />}
          <Text style={styles.actionCount}>{item.likes?.length || 0}</Text>
        </Ripple>
        <Ripple accessibilityLabel="Comments" style={styles.actionBtn} onPress={() => onOpenComments(item.id)}>
          <Ionicons name="chatbubble" size={25} color="#fff" />
          <Text style={styles.actionCount}>{item.comments?.length ?? item.comment_count ?? 0}</Text>
        </Ripple>
        <Ripple accessibilityLabel="Share" style={styles.actionBtn} onPress={() => onShare(item)}>
          <Ionicons name="arrow-redo" size={26} color="#fff" />
          <Text style={styles.actionCount}>Share</Text>
        </Ripple>
        <Ripple accessibilityLabel={isSaved ? 'Unsave' : 'Save'} style={styles.actionBtn} onPress={toggleSaved}>
          <Ionicons name={isSaved ? 'bookmark' : 'bookmark-outline'} size={24} color={isSaved ? '#fcd34d' : '#fff'} />
          <Text style={styles.actionCount}>{isSaved ? 'Saved' : 'Save'}</Text>
        </Ripple>
        {gift && <Ripple accessibilityLabel="Gift Mobcoins" style={styles.actionBtn} onPress={gift}>
          <Ionicons name="gift" size={25} color="#fcd34d" />
        </Ripple>}
        {!short && <Ripple accessibilityLabel={'@' + item.username} onPress={openProfile}>{picture}</Ripple>}
      </View>
      <View style={[styles.bottomInfo, { bottom: isVideo ? 52 : 18 }]}>
        <Ripple onPress={openProfile}><Text style={styles.snapFullname} numberOfLines={1}>{name}</Text></Ripple>
        {!!item.text && !!mediaUrl && <ScrollView style={{ maxHeight: containerHeight * 0.35 }} nestedScrollEnabled>
          <SnapText text={item.text} expanded={expanded} onToggle={() => onToggleText(item.id)} />
        </ScrollView>}
      </View>
      {options && <SnapOptions item={item} media={mediaUrl} saved={isSaved} close={() => setOptions(false)}
        save={toggleSaved} share={() => onShare(item)} gift={gift} react={() => onOpenReactions(item.id)}
        signal={type => onSignal(item.id, type)} />}
    </View>
  );
});

function CommentRow({ comment, snapUsername, onPress }: { comment: any; snapUsername: string; onPress: (username: string) => void }) {
  const profile = useProfileCache(comment.username);
  const initials = (profile?.fullname || comment.username || '?').slice(0, 2).toUpperCase();
  return (
    <Ripple style={styles.commentRow} onPress={() => onPress(comment.username)} activeOpacity={0.7}>
      {profile?.profile_pic ? (
        <Image source={{ uri: imageUrl(profile.profile_pic, 128) || undefined }} style={styles.commentAvatarImg} />
      ) : (
        <View style={[styles.commentAvatar, { backgroundColor: avatarColor(comment.username) }]}>
          <Text style={styles.commentAvatarText}>{initials}</Text>
        </View>
      )}
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
          <Text style={styles.commentFullname}>{profile?.fullname || comment.username}</Text>
          {comment.username === snapUsername && (
            <View style={styles.creatorBadge}>
              <Text style={styles.creatorBadgeText}>CREATOR</Text>
            </View>
          )}
          {profile?.verified && (
            <View style={styles.commentVerifiedBadge}>
              <Ionicons name="checkmark" size={8} color="#fff" />
            </View>
          )}
          {comment.createdAt && (
            <Text style={styles.commentTime}>{timeAgo(comment.createdAt)}</Text>
          )}
        </View>
        <StickerComment text={comment.text} style={styles.commentText} />
      </View>
    </Ripple>
  );
}

export default function SnapsScreen({ navigation, route }: { navigation: any; route?: any }) {
  const { colors, isDark } = useTheme();
  const { username } = useAuth();
  const insets = useSafeAreaInsets();
  const [containerHeight, setContainerHeight] = useState(SCREEN_HEIGHT);
  const embedded = !!navigation.getState().routes.some((r: any) => r.name === 'Home');
  const sharedVideo = route?.params?.sharedVideo as { uri: string; name?: string; type?: string; size?: number } | undefined;
  const sharedCaption = route?.params?.sharedCaption as string | undefined;
  const startSnapId = route?.params?.startSnapId as string | undefined;

  const [snaps, setSnaps] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [showUpload, setShowUpload] = useState(false);
  const [showSnapsCamera, setShowSnapsCamera] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [selectedVideo, setSelectedVideo] = useState<any>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [caption, setCaption] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [showReactions, setShowReactions] = useState<string | number | null>(null);
  const [showComments, setShowComments] = useState<string | number | null>(null);
  const [showGift, setShowGift] = useState<any>(null);
  const [expandedText, setExpandedText] = useState<Record<string, boolean>>({});
  const [commentText, setCommentText] = useState('');
  const [stickerUrl, setStickerUrl] = useState<string | null>(null);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [reactingPost, setReactingPost] = useState<string | number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchSnapQuery, setSearchSnapQuery] = useState('');
  const [searchSnapResults, setSearchSnapResults] = useState<any[]>([]);
  const [searchingSnaps, setSearchingSnaps] = useState(false);
  const flatListRef = useRef<FlatList>(null);
  const [wizardStep, setWizardStep] = useState(1);
  const [captionCursor, setCaptionCursor] = useState(0);
  const commentInputRef = useRef<TextInput>(null);
  const [commentCursor, setCommentCursor] = useState(0);

  // Seen-posts tracking
  const viewabilityConfigCallbackRef = useRef(({ changed, viewableItems }: any) => {
    if (viewableItems.length > 0) {
      setActiveIndex(viewableItems[0].index || 0);
    }
    const ids = changed.filter((c: any) => c.isViewable).map((c: any) => String(c.item?.id));
    if (ids.length) markSeen(ids);
  });

  const [snapPage, setSnapPage] = useState(1);
  const snapLayout = useCallback((_: unknown, index: number) =>
    ({ length: containerHeight, offset: containerHeight * index, index }), [containerHeight]);
  const [hasMoreSnaps, setHasMoreSnaps] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const appending = useRef(false);
  const hidden = useRef(new Set<string>());
  const isFocused = useIsFocused();
  const sharing = React.useContext(Sharing);
  const share = useShare();
  const blocked = !!(sharing || menuOpen || showSearch || showCreateModal || showUpload || showSnapsCamera || showComments || showReactions || showGift);


  useEffect(() => {
    loadSnaps(1, false, startSnapId);
    return () => { generation.current++; };
  }, [startSnapId, route?.params?.refresh, username]);

  useEffect(() => {
    if (route?.params?.comments && startSnapId) setShowComments(startSnapId);
  }, [route?.params?.comments, startSnapId]);

  useEffect(() => {
    if (route?.params?.create) setShowUpload(true);
  }, [route?.params?.create]);

  // Video shared into the app from another app (Share to Textmob / deep link)
  useEffect(() => {
    if (sharedVideo && sharedVideo.uri) {
      setSelectedVideo({
        uri: sharedVideo.uri,
        fileName: sharedVideo.name || `snap_${Date.now()}.mp4`,
        mimeType: sharedVideo.type || 'video/mp4',
        fileSize: sharedVideo.size,
      });
      if (typeof sharedCaption === 'string') setCaption(sharedCaption);
      setShowCreateModal(true);
    }
  }, [sharedVideo, sharedCaption]);

  async function loadSnaps(pg = 1, append = false, target?: string) {
    if (append && appending.current) return;
    if (!append) {
      generation.current++;
      setLoading(true);
      setError('');
      setActiveIndex(0);
      flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
      if (target) setSnaps([]);
    }
    appending.current = append;
    const request = generation.current;
    const limit = pg === 1 ? 10 : 5;
    try {
      const feed = getSnapsFeedAPI(username || undefined, limit, getSeenParam() || undefined, pg);
      if (target) {
        const result = await getSnapAPI(target);
        if (request !== generation.current) return;
        if (result.ok && result.data?.id) {
          setSnaps([result.data]);
          markSeen([String(target)]);
          setLoading(false);
        } else {
          setError('Snap not found');
          setShowComments(null);
          return;
        }
      }
      const result = await feed;
      if (request !== generation.current) return;
      if (!result.ok || !result.data) {
        if (!target && !append) setError('Could not load snaps');
        return;
      }
      const list: Post[] = Array.isArray(result.data) ? result.data : result.data.snaps || [];
      setSnaps(previous => {
        const seen = new Set(hidden.current);
        return (append || target ? [...previous, ...list] : list).filter(snap => {
          if (!snap?.id || seen.has(String(snap.id))) return false;
          seen.add(String(snap.id));
          return true;
        });
      });
      setHasMoreSnaps(list.length > 0 && (result.data.hasMore ?? list.length >= limit));
      setSnapPage(pg);
    } finally {
      if (request === generation.current) {
        appending.current = false;
        setLoading(false);
      }
    }
  }
  const loadMoreSnaps = () => {
    if (!loading && hasMoreSnaps && snaps.length) loadSnaps(snapPage + 1, true);
  };

  const pendingLikes = useRef(new Set<string>());
  const handleLike = useCallback(async (id: Post['id'], wasLiked: boolean) => {
    if (!username || pendingLikes.current.has(String(id))) return;
    pendingLikes.current.add(String(id));
    const update = (liked: boolean) => setSnaps(prev => prev.map(p => {
      if (p.id !== id) return p;
      const others = (p.likes || []).filter(u => u !== username);
      return { ...p, likes: liked ? [...others, username] : others };
    }));
    update(!wasLiked);
    try {
      const result = await likePostAPI(String(id), username, wasLiked ? 'unlike' : 'like');
      if (!result.ok) { update(wasLiked); Alert.alert('Could not update your like.'); }
    } finally { pendingLikes.current.delete(String(id)); }
  }, [username]);

  const handleNegativeSignal = useCallback(async (id: Post['id'], signalType: 'not_interested' | 'report') => {
    const postId = String(id);
    const res = await apiPost('/negative-signal', { username, postId, signalType, contentType: 'snap' });
    if (!res.ok) { Alert.alert('Could not send feedback. Please try again.'); return; }
    hidden.current.add(postId);
    setSnaps(prev => prev.filter(p => String(p.id) !== postId));
    setActiveIndex(index => Math.max(0, Math.min(index, snaps.length - 2)));
    Alert.alert(signalType === 'report' ? 'Reported' : 'Got it', signalType === 'report' ? 'Thanks for reporting this snap.' : "You'll see fewer snaps like this.");
  }, [username, snaps.length]);

  const handleReact = async (postId: string | number, emoji: string) => {
    if (!username) { Alert.alert('Sign in', 'Log in to react'); return; }
    setShowReactions(null);
    setReactingPost(postId);
    const result = await reactPostAPI(String(postId), username, emoji, emoji);
    setReactingPost(null);
    if (!result.ok) { Alert.alert('Could not save reaction'); return; }
    setSnaps(prev => prev.map(p => p.id === postId ? {
      ...p, reactions: result.data?.reactions || [...(p.reactions || []).filter(r => r.username !== username), { username, type: 'reaction', reaction: emoji }]
    } : p));
  };

  const handleComment = async (id: string | number) => {
    const postId = snaps.find(p => String(p.id) === String(id))?.id;
    if (postId == null) return;
    if (!username) { Alert.alert('Sign in', 'Log in to comment'); return; }
    const payload = withSticker(commentText, stickerUrl);
    if (!payload || commenting) return;
    // Optimistic: the old code only appended the comment after the API call
    // resolved, so stickers/text looked like they "did nothing" until then.
    const optimistic = { id: String(Date.now()), username: username || '', text: payload };
    setSnaps(prev => prev.map(p => p.id === postId ? {
      ...p, comments: [...(p.comments || []), optimistic]
    } : p));
    setCommentText('');
    setStickerUrl(null);
    setCommenting(true);
    const res = await addCommentAPI(String(postId), username, payload).catch(() => null);
    if (!res?.ok) {
      // Roll back so a failed send doesn't leave a phantom comment behind.
      setSnaps(prev => prev.map(p => p.id === postId ? {
        ...p, comments: (p.comments || []).filter(c => c.id !== optimistic.id)
      } : p));
      setCommentText(commentText);
      setStickerUrl(stickerUrl);
    }
    setCommenting(false);
  };

  const searchVersion = useRef(0);
  useEffect(() => {
    if (!showSearch) return;
    const version = ++searchVersion.current;
    if (!searchSnapQuery.trim()) { setSearchSnapResults([]); setSearchingSnaps(false); return; }
    setSearchingSnaps(true);
    const timer = setTimeout(() => handleSearchSnaps(searchSnapQuery, version), 250);
    return () => { searchVersion.current++; clearTimeout(timer); };
  }, [showSearch, searchSnapQuery]);

  const handleSearchSnaps = async (q: string, version: number) => {
    if (!q.trim()) { setSearchSnapResults([]); setSearchingSnaps(false); return; }
    setSearchingSnaps(true);
    try {
      const res = await apiGet(`/snaps-search?query=${encodeURIComponent(q.trim())}&limit=20`);
      if (version === searchVersion.current && res.ok && res.data) {
        const list = Array.isArray(res.data) ? res.data : (res.data.snaps || []);
        setSearchSnapResults(list);
      }
    } catch (e) { /* ignore */ } finally {
      if (version === searchVersion.current) setSearchingSnaps(false);
    }
  };

  const handleSnapSearchPress = useCallback((snap: Post) => {
    setShowSearch(false);
    setSearchSnapQuery('');
    setSearchSnapResults([]);
    generation.current++;
    appending.current = false;
    setLoading(false);
    setActiveIndex(0);
    flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    setSnaps(prev => [snap, ...prev.filter(item => String(item.id) !== String(snap.id))]);
  }, []);

  const handleShare = useCallback((item: Post) => share(postShare(item, true)), [share]);

  const getUploadAsset = (asset: any) => ({
    uri: asset.uri,
    name: asset.fileName || `snap_${Date.now()}.mp4`,
    type: asset.mimeType || 'video/mp4',
  });

  const checkVideoSize = (asset: any) => {
    if (asset.fileSize && asset.fileSize > MAX_SNAP_VIDEO_BYTES) {
      Alert.alert('File too large', 'Video must be under 100 MB');
      return false;
    }
    return true;
  };

  const pickVideo = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], quality: 0.8 });
    if (!result.canceled && result.assets[0]) {
      if (!checkVideoSize(result.assets[0])) return;
      setShowUpload(false);
      setSelectedVideo(result.assets[0]);
      setCaption('');
      setShowCreateModal(true);
    }
  };

  const recordVideo = () => {
    // In-app camera: the system camera could not record video here (and this
    // screen sits outside the Louda store — mount our own InAppCamera).
    // Close the upload Modal first: RN Modals are their own native window,
    // above any overlay rendered at this screen's root.
    setShowUpload(false);
    setShowSnapsCamera(true);
  };

  const onSnapCapture = (file: { uri: string; fileName: string; mimeType: string; fileSize?: number }) => {
    setShowSnapsCamera(false);
    if (file.fileSize && file.fileSize > MAX_SNAP_VIDEO_BYTES) {
      Alert.alert('File too large', 'Video must be under 100 MB');
      return;
    }
    setSelectedVideo({
      uri: file.uri,
      fileName: file.fileName,
      mimeType: file.mimeType,
      fileSize: file.fileSize ?? 0,
    });
    setCaption('');
    setShowCreateModal(true);
  };

  const MAX_SNAP_VIDEO_BYTES = 100 * 1024 * 1024;

  const handleCreateSnap = async () => {
    if (!selectedVideo || !username || uploading) return;
    if (selectedVideo.fileSize && selectedVideo.fileSize > MAX_SNAP_VIDEO_BYTES) {
      Alert.alert('File too large', 'Video must be under 100 MB');
      return;
    }
    setUploading(true);
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('username', username);
      fd.append('text', caption.trim() || ' ');
      await appendMedia(fd, 'media', getUploadAsset(selectedVideo));
      if (selectedCategories.length > 0) fd.append('categories', JSON.stringify(selectedCategories));
      const res = await uploadFile('/create-snap', fd, (p) => setUploadProgress(p));
      if (!res.ok) throw new Error(res.error || 'Upload failed');
      setSelectedVideo(null);
      setCaption('');
      setSelectedCategories([]);
      setUploading(false);
      setWizardStep(1);
      setShowCreateModal(false);
      loadSnaps();
      Alert.alert('Snap posted!', 'Your snap is live.');
    } catch (err) {
      console.error('Snap upload failed', err);
      setUploading(false);
      Alert.alert('Upload failed', 'Could not upload snap. Try again.');
    }
  };

  const closeCreateModal = useCallback(() => {
    if (uploading) return;
    setShowCreateModal(false);
    setSelectedVideo(null);
    setCaption('');
    setSelectedCategories([]);
    setWizardStep(1);
  }, [uploading]);

  const s = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const toggleSnapText = useCallback((id: string | number) => {
    setExpandedText(prev => ({ ...prev, [id]: !prev[id] }));
  }, []);
  const openComments = useCallback((id: string | number) => setShowComments(id), []);
  const openReactions = useCallback((id: string | number) => setShowReactions(id), []);
  const openGift = useCallback((item: Post) => setShowGift(item), []);
  const toggleMute = useCallback(() => setMuted(m => !m), []);

  const renderItem = useCallback(({ item, index }: { item: Post; index: number }) => {
    const expanded = expandedText[item.id];
    return (
      <SnapItemView
        item={item}
        isActive={isFocused && index === activeIndex}
        blocked={blocked && index === activeIndex}
        onSignal={handleNegativeSignal}
        username={username}
        containerHeight={containerHeight}
        muted={index === activeIndex && muted}
        expanded={expanded}
        onLike={handleLike}
        onToggleText={toggleSnapText}
        onOpenComments={openComments}
        onOpenReactions={openReactions}
        onOpenGift={openGift}
        onToggleMute={toggleMute}
        onShare={handleShare}
      />
    );
  }, [activeIndex, isFocused, blocked, handleNegativeSignal, muted, username, containerHeight, expandedText, handleLike, handleShare, toggleSnapText, openComments, openReactions, openGift, toggleMute]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 8) }}>
      <FeedHeader snaps navigation={navigation} refresh={() => loadSnaps()}
        onPosts={() => embedded ? navigation.navigate('Home') : navigation.popTo('MainTabs', { screen: 'Home' })}>
        <Dock route="Snaps" navigation={navigation} stacked={!embedded} snapTools={{
          search: () => setShowSearch(true), refresh: () => loadSnaps(),
          create: () => setShowUpload(true), onOpenChange: setMenuOpen,
        }} />
      </FeedHeader>
      <View style={{ flex: 1, paddingHorizontal: 12, paddingTop: 8, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: '100%', maxWidth: 400, aspectRatio: 9 / 16, maxHeight: '100%', overflow: 'hidden',
        borderRadius: 28, borderColor: colors.border, borderWidth: snaps.length ? 1 : 0, backgroundColor: snaps.length ? '#020617' : colors.background }}
        >

      <FlatList
        ref={flatListRef}
        onLayout={e => { if (e.nativeEvent.layout.height > 0) setContainerHeight(e.nativeEvent.layout.height); }}
        data={snaps}
        renderItem={renderItem}
        keyExtractor={(item) => String(item.id)}
        pagingEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={containerHeight}
        snapToAlignment="start"
        decelerationRate="fast"
        onViewableItemsChanged={viewabilityConfigCallbackRef.current}
        viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
        getItemLayout={snapLayout}
        // Full-screen snap cells: the default window mounts ~10 of them, each
        // with a full-resolution decode. Keep the window tight around the one
        // the user is actually on.
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => loadSnaps(1)} tintColor="#fff" />}
        onEndReached={loadMoreSnaps}
        onEndReachedThreshold={2}
        ListEmptyComponent={<View style={{ height: containerHeight, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
          {loading ? <ActivityIndicator color={colors.primary} /> : <>
            <Ionicons name="videocam-outline" size={32} color={colors.primary} />
            <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>{error || 'No Snaps Yet'}</Text>
            {!error && <Text style={{ color: colors.textSecondary }}>Be the first to share a moment</Text>}
            <Ripple style={{ paddingHorizontal: 24, paddingVertical: 12, borderRadius: 24, backgroundColor: colors.brand }}
              onPress={() => error ? loadSnaps(1, false, startSnapId) : setShowUpload(true)}>
              <Text style={{ color: '#fff', fontWeight: '700' }}>{error ? 'Try again' : '✦ Create First Snap'}</Text>
            </Ripple>
          </>}
        </View>}
      />
      </View>
      </View>
      {/* Search modal */}
      <Modal visible={showSearch} transparent animationType="slide" onRequestClose={() => { setShowSearch(false); setSearchSnapQuery(''); setSearchSnapResults([]); }}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={[styles.commentHeader, { borderBottomColor: colors.border }]}>
            <Ripple onPress={() => { setShowSearch(false); setSearchSnapQuery(''); setSearchSnapResults([]); }}>
              <Text style={{ color: colors.textSecondary, fontSize: 16 }}>Cancel</Text>
            </Ripple>
            <Text style={[styles.commentHeaderTitle, { color: colors.textPrimary }]}>Search Snaps</Text>
            <View style={{ width: 50 }} />
          </View>
          <View style={{ padding: 12 }}>
            <TextInput
              style={[styles.commentInput, { backgroundColor: isDark ? '#303030' : '#f3f4f6', color: colors.textPrimary, fontSize: 15 }]}
              placeholder="Search snaps..."
              placeholderTextColor={colors.textSecondary}
              value={searchSnapQuery}
              onChangeText={setSearchSnapQuery}
              autoFocus
            />
          </View>
          {searchingSnaps ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', padding: 4, gap: 4 }}>
              {[1,2,3,4,5,6].map(i => (
                <View key={i} style={{ width: (Dimensions.get('window').width - 12) / 2, aspectRatio: 9/16, borderRadius: 12, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' }} />
              ))}
            </View>
          ) : searchSnapResults.length > 0 ? (
            <FlatList
              data={searchSnapResults}
              keyExtractor={(item, i) => String(item.id || i)}
              numColumns={2}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={7}
              removeClippedSubviews
              contentContainerStyle={{ padding: 4 }}
              columnWrapperStyle={{ gap: 4 }}
              renderItem={({ item }) => (
                <Ripple
                  style={{ width: (Dimensions.get('window').width - 12) / 2, borderRadius: 12, overflow: 'hidden', marginBottom: 4 }}
                  activeOpacity={0.85}
                  onPress={() => handleSnapSearchPress(item)}
                >
                  {item.media?.[0] ? (
                    <View>
                      <Image source={{ uri: snapThumb(item.media[0]) }} style={{ width: '100%', aspectRatio: 9/16, backgroundColor: '#111' }} resizeMode="cover" />
                      <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, paddingTop: 30, paddingBottom: 8, paddingHorizontal: 8, backgroundColor: 'rgba(0,0,0,0.6)' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 }}>
                          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>@{item.username}</Text>
                          {item.verified && <Ionicons name="checkmark-circle" size={11} color="#60a5fa" />}
                        </View>
                        {item.text ? <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 9, marginBottom: 4 }} numberOfLines={1}>{item.text}</Text> : null}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                            <Ionicons name="heart" size={11} color="#fff" />
                            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>{(item.likes || []).length}</Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                            <Ionicons name="eye" size={11} color="#fff" />
                            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>{(() => {
                              const v = item.view_count ?? (Array.isArray(item.views) ? item.views.length : 0);
                              const n = Number(v) || 0;
                              if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
                              if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
                              return String(n);
                            })()}</Text>
                          </View>
                        </View>
                      </View>
                    </View>
                  ) : (
                    <View style={{ width: '100%', aspectRatio: 9/16, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="videocam" size={24} color="rgba(255,255,255,0.15)" />
                    </View>
                  )}
                </Ripple>
              )}
              ListEmptyComponent={<Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 40 }}>No snaps found</Text>}
            />
          ) : searchSnapQuery.trim() ? (
            <View style={{ alignItems: 'center', marginTop: 60 }}>
              <View style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                <Ionicons name="search" size={24} color={colors.textSecondary} />
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 14, fontWeight: '600' }}>No snaps found</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 4 }}>Try a different search term</Text>
            </View>
          ) : (
            <View style={{ alignItems: 'center', marginTop: 60 }}>
              <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: isDark ? 'rgba(43,62,232,0.15)' : 'rgba(43,62,232,0.1)', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
                <Ionicons name="search" size={28} color="#60a5fa" />
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 15, fontWeight: '600' }}>Discover snaps</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 6, opacity: 0.6 }}>Search by caption or hashtag</Text>
            </View>
          )}
        </SafeAreaView>
      </Modal>

      {/* Upload modal */}
      <Modal visible={showUpload} transparent animationType="fade" onRequestClose={() => setShowUpload(false)}>
        <Ripple accessibilityRole={undefined} style={styles.modalOverlay} activeOpacity={1} onPress={() => setShowUpload(false)}>
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Ripple style={styles.uploadOption} onPress={recordVideo}>
              <Ionicons name="camera" size={24} color={colors.textPrimary} />
              <Text style={[styles.uploadOptionText, { color: colors.textPrimary }]}>Record Video</Text>
            </Ripple>
            <Ripple style={styles.uploadOption} onPress={pickVideo}>
              <Ionicons name="videocam" size={24} color={colors.textPrimary} />
              <Text style={[styles.uploadOptionText, { color: colors.textPrimary }]}>Upload Video</Text>
            </Ripple>
          </View>
        </Ripple>
      </Modal>

      {/* In-app video camera (Record Video) */}
      {showSnapsCamera && (
        <InAppCamera
          mode="video"
          filePrefix="snap"
          hint="Tap to record · Tap to stop"
          onCancel={() => setShowSnapsCamera(false)}
          onCapture={onSnapCapture}
        />
      )}

      {/* Create Snap Modal - 3-Step Wizard */}
      <Modal visible={showCreateModal} transparent animationType="slide" onRequestClose={closeCreateModal}>
        <View style={styles.modalOverlay}>
          <Ripple style={styles.modalBackdrop} activeOpacity={1} onPress={closeCreateModal} />
          <View style={[styles.createModalContent, { backgroundColor: colors.card }]}>
            <View style={styles.createModalHeader}>
              <Text style={[styles.createModalTitle, { color: colors.textPrimary }]}>New Snap</Text>
              <Ripple onPress={closeCreateModal}>
                <Ionicons name="close" size={24} color={colors.textPrimary} />
              </Ripple>
            </View>

            {uploading ? (
              <View style={styles.uploadingInModal}>
                <ActivityIndicator size="large" color="#2B3EE8" />
                <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '700', marginTop: 16 }}>
                  Uploading your snap…
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 6 }}>
                  {uploadProgress}%
                </Text>
                <View style={styles.progressBarBg}>
                  <View style={[styles.progressBarFill, { width: `${uploadProgress}%` }]} />
                </View>
                <Text style={{ color: '#f59e0b', fontSize: 12, fontWeight: '700', marginTop: 20, textAlign: 'center' }}>
                  Please don't leave this page until the upload finishes.
                </Text>
              </View>
            ) : (
              <React.Fragment>
            {/* Step Indicators */}
            <View style={styles.stepIndicator}>
              {[{ n: 1, l: 'Video' }, { n: 2, l: 'Caption' }, { n: 3, l: 'Category' }].map((s, i) => (
                <React.Fragment key={s.n}>
                  <View style={styles.stepDotRow}>
                    <View style={[styles.stepDot, wizardStep >= s.n ? styles.stepDotActive : styles.stepDotInactive, { borderColor: wizardStep >= s.n ? '#2B3EE8' : colors.border }]}>
                      <Text style={[styles.stepDotText, { color: wizardStep >= s.n ? '#fff' : colors.textSecondary }]}>{s.n}</Text>
                    </View>
                    <Text style={[styles.stepLabel, { color: wizardStep >= s.n ? colors.textPrimary : colors.textSecondary }]}>{s.l}</Text>
                  </View>
                  {i < 2 && <View style={[styles.stepConnector, { backgroundColor: wizardStep > s.n ? '#2B3EE8' : colors.border }]} />}
                </React.Fragment>
              ))}
            </View>

            {/* Step 1: Video */}
            {wizardStep === 1 && (
              <View>
                {selectedVideo ? (
                  <View style={styles.createVideoPreview}>
                    <SnapVideoPreview uri={selectedVideo.uri} />
                    <Ripple style={styles.changeVideoBtn} onPress={() => { setShowCreateModal(false); setShowUpload(true); }}>
                      <Ionicons name="refresh" size={18} color="#fff" />
                      <Text style={styles.changeVideoText}>Change</Text>
                    </Ripple>
                  </View>
                ) : (
                  <View style={[styles.noVideoPlaceholder, { borderColor: colors.border }]}>
                    <Ionicons name="videocam-outline" size={48} color={colors.textSecondary} />
                    <Text style={{ color: colors.textSecondary, marginTop: 8 }}>No video selected</Text>
                  </View>
                )}
                <Ripple style={styles.postSnapBtn} onPress={() => setWizardStep(2)} disabled={!selectedVideo}>
                  <Text style={styles.postSnapBtnText}>Next →</Text>
                </Ripple>
              </View>
            )}

            {/* Step 2: Caption */}
            {wizardStep === 2 && (
              <View>
                <View style={{ position: 'relative' }}>
                  <TextInput
                    ref={commentInputRef}
                    style={[styles.captionInput, { backgroundColor: isDark ? '#303030' : '#f3f4f6', color: colors.textPrimary }]}
                    placeholder="Add a caption…"
                    placeholderTextColor={colors.textSecondary}
                    value={caption}
                    onChangeText={setCaption}
                    onSelectionChange={(e) => setCaptionCursor(e.nativeEvent.selection.start)}
                    maxLength={280}
                    multiline
                  />
                  <MentionAutocomplete
                    text={caption}
                    cursorPosition={captionCursor}
                    onChangeText={setCaption}
                    colors={colors}
                    isDark={isDark}
                  />
                </View>
                <Text style={[styles.charCount, { color: colors.textSecondary }]}>{caption.length}/280</Text>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <Ripple style={[styles.postSnapBtn, { flex: 1, backgroundColor: isDark ? '#374151' : '#e5e7eb' }]} onPress={() => setWizardStep(1)}>
                    <Text style={[styles.postSnapBtnText, { color: colors.textPrimary }]}>← Back</Text>
                  </Ripple>
                  <Ripple style={[styles.postSnapBtn, { flex: 1 }]} onPress={() => setWizardStep(3)}>
                    <Text style={styles.postSnapBtnText}>Next →</Text>
                  </Ripple>
                </View>
              </View>
            )}

            {/* Step 3: Category */}
            {wizardStep === 3 && (
              <View>
                {selectedVideo && (
                  <View style={styles.createVideoPreviewSmall}>
                    <SnapVideoPreview uri={selectedVideo.uri} />
                  </View>
                )}
                {caption ? (
                  <Text style={[styles.captionPreview, { color: colors.textSecondary }]} numberOfLines={2}>{caption}</Text>
                ) : null}
                <Text style={[styles.stepSectionTitle, { color: colors.textPrimary }]}>Categories</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                  {CATEGORIES.map(cat => {
                    const isSelected = selectedCategories.includes(cat.id);
                    return (
                      <Ripple key={cat.id} onPress={() => setSelectedCategories(prev => prev.includes(cat.id) ? prev.filter(c => c !== cat.id) : [...prev, cat.id])}
                        style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: isSelected ? cat.color + '30' : (isDark ? '#303030' : '#f3f4f6') }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: isSelected ? cat.color : colors.textSecondary }}>{cat.name}</Text>
                      </Ripple>
                    );
                  })}
                </View>
                <Ripple style={styles.postSnapBtn} onPress={() => { setWizardStep(1); handleCreateSnap(); }}>
                  <Text style={styles.postSnapBtnText}>✦ Post Snap</Text>
                </Ripple>
                <Ripple style={{ paddingVertical: 10, alignItems: 'center', marginTop: 8 }} onPress={() => setWizardStep(2)}>
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>← Back</Text>
                </Ripple>
              </View>
            )}
              </React.Fragment>
            )}
          </View>
        </View>
      </Modal>

      {/* Reactions modal */}
      <Modal visible={!!showReactions} transparent animationType="slide" onRequestClose={() => setShowReactions(null)}>
        <Ripple accessibilityRole={undefined} style={styles.modalOverlay} activeOpacity={1} onPress={() => setShowReactions(null)}>
          <View style={[styles.reactionsSheet, { backgroundColor: colors.card }]}>
            <Text style={[styles.reactionsTitle, { color: colors.textPrimary }]}>React</Text>
            <View style={styles.emojiGrid}>
              {EMOJIS.map(e => (
                <Ripple key={e} style={[styles.emojiBtn, reactingPost === showReactions && { opacity: 0.5 }]}
                  onPress={() => showReactions && handleReact(showReactions, e)}>
                  <Text style={{ fontSize: 28 }}>{e}</Text>
                </Ripple>
              ))}
            </View>
          </View>
        </Ripple>
      </Modal>

      {/* Comments modal */}
      <Modal visible={!!showComments} animationType="slide" onRequestClose={() => setShowComments(null)}>
        <SafeAreaView style={[s.safe, { backgroundColor: colors.background }]}>
          {/* Android's window resize does not apply inside a Modal, and iOS
              never resizes for the keyboard — without this the input sits
              behind the keyboard. */}
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            <View style={[styles.commentHeader, { borderBottomColor: colors.border }]}>
              <Ripple onPress={() => setShowComments(null)}>
                <Text style={{ color: colors.textSecondary, fontSize: 16 }}>Close</Text>
              </Ripple>
              <Text style={[styles.commentHeaderTitle, { color: colors.textPrimary }]}>Comments</Text>
              <View style={{ width: 40 }} />
            </View>
            <FlatList
              data={snaps.find(p => String(p.id) === String(showComments))?.comments || []}
              keyExtractor={(item, i) => item.id || String(i)}
              renderItem={({ item: c }) => (
                <CommentRow comment={c} snapUsername={snaps.find(p => String(p.id) === String(showComments))?.username || ''} onPress={(u) => { setShowComments(null); navigation.navigate('Profile', { username: u }); }} />
              )}
              ListEmptyComponent={
                <View style={{ alignItems: 'center', paddingTop: 60 }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>No comments yet</Text>
                </View>
              }
              keyboardShouldPersistTaps="handled"
            />
            {stickerUrl ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.card }}>
                <Image source={{ uri: stickerUrl }} style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: isDark ? '#0f172a' : '#e5e7eb' }} resizeMode="cover" />
                <Ripple onPress={() => setStickerUrl(null)} style={{ padding: 4 }}>
                  <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                </Ripple>
              </View>
            ) : null}
            <View style={[styles.commentInputRow, { borderTopColor: colors.border, backgroundColor: colors.card, position: 'relative' }]}>
              <Ripple onPress={() => setShowStickerPicker(true)} style={{ padding: 8 }}>
                <Ionicons name="image-outline" size={20} color={colors.textSecondary} />
              </Ripple>
              <View style={{ flex: 1, position: 'relative' }}>
                <TextInput ref={commentInputRef}
                  style={[styles.commentInput, { backgroundColor: isDark ? '#303030' : '#f3f4f6', color: colors.textPrimary }]}
                  placeholder="Add a comment..." placeholderTextColor={colors.textSecondary}
                  value={commentText} onChangeText={setCommentText}
                  onSelectionChange={(e) => setCommentCursor(e.nativeEvent.selection.start)}
                />
                <MentionAutocomplete
                  text={commentText}
                  cursorPosition={commentCursor}
                  onChangeText={setCommentText}
                  colors={colors}
                  isDark={isDark}
                />
              </View>
              <Ripple style={[styles.commentSendBtn, commenting && { opacity: 0.5 }]}
                onPress={() => showComments && handleComment(showComments)} disabled={commenting || (!commentText.trim() && !stickerUrl)}>
                {commenting ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="send" size={18} color="#fff" />}
              </Ripple>
            </View>
          </KeyboardAvoidingView>
          <StickerPicker
            visible={showStickerPicker}
            onSelect={(url) => { setStickerUrl(url); setShowStickerPicker(false); commentInputRef.current?.focus(); }}
            onClose={() => setShowStickerPicker(false)}
          />
        </SafeAreaView>
      </Modal>

      {/* Gift modal */}
      <GiftCoinsModal
        visible={!!showGift}
        onClose={() => setShowGift(null)}
        recipientUsername={showGift?.username || ''}
        recipientFullname={showGift?.fullname}
        recipientAvatar={showGift?.profile_pic}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  snapContainer: { width: '100%', position: 'relative' },
  authorRow: { position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  control: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  snapVideo: { width: '100%', height: '100%' },
  snapTextFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  snapFallbackText: { color: '#fff', fontSize: 18, textAlign: 'center', lineHeight: 26 },
  rightActions: { position: 'absolute', right: 9, alignItems: 'center', gap: 18, zIndex: 10 },
  actionBtn: { alignItems: 'center', justifyContent: 'center', width: 42, minHeight: 40, gap: 2 },
  actionCount: { color: '#fff', fontSize: 11, fontWeight: '600' },
  bottomInfo: { position: 'absolute', left: 16, right: 60, zIndex: 10 },
  miniAvatar: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#fffd', alignItems: 'center', justifyContent: 'center' },
  miniAvatarImg: { width: 26, height: 26, borderRadius: 13 },
  miniAvatarImgBorder: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: 'rgba(255,255,255,0.8)' },
  miniAvatarText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  snapFullname: { color: '#fff', fontSize: 14, fontWeight: '800' },
  snapUsername: { color: 'rgba(255,255,255,0.6)', fontSize: 11 },
  miniVerified: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#2B3EE8', alignItems: 'center', justifyContent: 'center', marginLeft: 0 },
  followChip: { minWidth: 64, minHeight: 30, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, borderWidth: 1, borderColor: '#fff' },
  followChipText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  snapText: { color: 'rgba(255,255,255,0.9)', fontSize: 13, lineHeight: 18, marginTop: 6, textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  seeMore: { color: 'rgba(255,255,255,0.7)', fontSize: 11, fontWeight: '600', marginTop: 2 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalBackdrop: { ...StyleSheet.absoluteFill },
  modalContent: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40, gap: 12 },
  uploadOption: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 12 },
  uploadOptionText: { fontSize: 16, fontWeight: '600' },
  reactionsSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 16, paddingBottom: 40 },
  reactionsTitle: { fontSize: 16, fontWeight: '700', marginBottom: 12, textAlign: 'center' },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  emojiBtn: { width: '20%', alignItems: 'center', paddingVertical: 8 },
  commentHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 52, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  commentHeaderTitle: { fontSize: 17, fontWeight: '700' },
  commentRow: { flexDirection: 'row', gap: 10, padding: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  commentAvatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  commentAvatarImg: { width: 32, height: 32, borderRadius: 16 },
  commentAvatarText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  commentFullname: { fontSize: 12, fontWeight: '700' },
  creatorBadge: { backgroundColor: 'rgba(37,99,235,.2)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 },
  creatorBadgeText: { fontSize: 9, fontWeight: '800', color: '#2B3EE8', letterSpacing: 0.5 },
  commentVerifiedBadge: { backgroundColor: '#2B3EE8', borderRadius: 8, width: 14, height: 14, alignItems: 'center', justifyContent: 'center' },
  commentTime: { fontSize: 11, color: 'rgba(255,255,255,.35)', marginLeft: 'auto' },
  commentText: { fontSize: 13, marginTop: 3, lineHeight: 17 },
  commentInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: StyleSheet.hairlineWidth },
  commentInput: { flex: 1, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, fontSize: 13 },
  commentSendBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#2B3EE8', alignItems: 'center', justifyContent: 'center' },
  uploadingInModal: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
  progressBarBg: { width: 200, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.2)', marginTop: 8, overflow: 'hidden' },
  progressBarFill: { height: '100%', borderRadius: 2, backgroundColor: '#2B3EE8' },
  stepIndicator: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 20, paddingHorizontal: 16 },
  stepDotRow: { alignItems: 'center', gap: 4 },
  stepDot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  stepDotActive: { backgroundColor: '#2B3EE8', borderColor: '#2B3EE8' },
  stepDotInactive: { backgroundColor: 'transparent' },
  stepDotText: { fontSize: 12, fontWeight: '800' },
  stepLabel: { fontSize: 10, fontWeight: '600', marginTop: 2 },
  stepConnector: { flex: 1, height: 2, marginHorizontal: 8, marginTop: -12, borderRadius: 1 },
  stepSectionTitle: { fontSize: 13, fontWeight: '700', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  captionPreview: { fontSize: 13, marginBottom: 12, lineHeight: 18 },
  changeVideoBtn: { position: 'absolute', top: 8, right: 8, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 4 },
  changeVideoText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  noVideoPlaceholder: { height: 160, borderRadius: 12, borderWidth: 2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  createVideoPreviewSmall: { height: 120, borderRadius: 10, overflow: 'hidden', marginBottom: 12, backgroundColor: '#000' },
  createModalContent: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 40, minHeight: 350 },
  createModalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  createModalTitle: { fontSize: 18, fontWeight: '800' },
  createVideoPreview: { height: 200, borderRadius: 12, overflow: 'hidden', marginBottom: 12, backgroundColor: '#000' },
  createVideo: { width: '100%', height: '100%' },
  captionInput: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, minHeight: 80, textAlignVertical: 'top' },
  charCount: { fontSize: 11, textAlign: 'right', marginTop: 4, marginBottom: 12 },
  postSnapBtn: { backgroundColor: '#2B3EE8', paddingVertical: 14, borderRadius: 14, alignItems: 'center' },
  postSnapBtnText: { color: '#fff', fontSize: 16, fontWeight: '800' },
  likeAnimFloat: { position: 'absolute', right: 65, bottom: 240, zIndex: 15, },
});

function makeStyles(colors: any, isDark: boolean) { return StyleSheet.create({ safe: { flex: 1 } }); }
