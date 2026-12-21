import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  View,
  TextInput,
  ScrollView,
  Image,
  StyleSheet,
  ActivityIndicator,
  Keyboard,
  Platform,
} from 'react-native';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import {
  useAudioRecorder,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { useLoudaTheme } from './primitives';
import { Icons } from '../icons';
import {
  ALL_EMOJIS,
  EMOJI_CATEGORIES,
  STICKERS_DB,
  GIPHY_API_KEY,
  GIPHY_API_BASE,
  MAX_TEXTAREA_HEIGHT,
} from '../emojis';
import { uploadFile, deleteUpload } from '../api';
import { loudaAlert } from '../utils';
import { withExtension } from '../../utils/media';
import { getStore, setStore } from '../../utils/storage';
import { useLoudaStore } from '../store';

const FAV_KEY = 'louda:favEmojis';
const SAVED_KEY = 'louda:savedStickers';

// Recording must last at least one second; auto-stop after one minute.
const MIN_RECORD_MS = 1000;
const MAX_RECORD_MS = 60 * 1000;

function haptic(style: 'light' | 'success' | 'warning') {
  try {
    if (style === 'light') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    else if (style === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    else Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  } catch {
    /* haptics are a nicety — never break the send path */
  }
}

// Port of ChatInput (LoudaApp.jsx:3178-3875)
export function ChatInput({
  onSend,
  draftKey,
  onTyping,
  userId: _userId,
  chatId: _chatId,
  isGroup: _isGroup,
  replyTo,
  onCancelReply,
  editingMessage,
  onCancelEdit,
  onEdit,
  focusComposer,
}: {
  onSend: (payload: any) => boolean;
  draftKey: string;
  onTyping?: () => void;
  userId?: string;
  chatId?: string;
  isGroup?: boolean;
  replyTo?: any;
  onCancelReply?: () => void;
  editingMessage?: any;
  onCancelEdit?: () => void;
  onEdit?: (id: string, text: string) => void;
  focusComposer?: boolean;
}) {
  const { p, isDark } = useLoudaTheme();
  const insets = useSafeAreaInsets();
  const { setCameraRequest, drafts } = useLoudaStore();
  const mainInputRef = useRef<TextInput | null>(null);
  const [kbOpen, setKbOpen] = useState(false);
  const [text, setText] = useState(() => drafts.get(draftKey) || '');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [pickerTab, setPickerTab] = useState<'emoji' | 'sticker'>('emoji');
  const [stickerResults, setStickerResults] = useState<any[]>([]);
  const [previewMedia, setPreviewMedia] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [lastTypingSent, setLastTypingSent] = useState(0);
  const [stickerQuery, setStickerQuery] = useState('');
  const [emojiSearch, setEmojiSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState(0);
  const [stickerLoading, setStickerLoading] = useState(false);
  const [imagesLoadedCount, setImagesLoadedCount] = useState(0);
  const [isWaitingForImages, setIsWaitingForImages] = useState(false);
  const [favEmojis, setFavEmojis] = useState<string[]>([]);
  const [savedStickers, setSavedStickers] = useState<any[]>([]);
  const [inputHeight, setInputHeight] = useState(36);
  const [recordHint, setRecordHint] = useState(false);
  const recordHintTimerRef = useRef<any>(null);

  const stickerCache = useRef<Record<string, any[]>>({});
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<any>(null);
  const isCancelledRef = useRef(false);


  // Refs prevent duplicate recording starts while permissions are pending.
  const startingRef = useRef(false);
  const maxTimerRef = useRef<any>(null);
  const recStartRef = useRef(0);
  const recordingRef = useRef(false);

  // Push-tap intent: open the thread with the caret already in the composer.
  useEffect(() => {
    if (!focusComposer) return;
    const t = setTimeout(() => mainInputRef.current?.focus(), 400);
    return () => clearTimeout(t);
  }, [focusComposer]);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  // Home-indicator clearance only while the keyboard is closed — while it is
  // open the KeyboardAvoidingView already lifts the input.
  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(show as any, () => setKbOpen(true));
    const b = Keyboard.addListener(hide as any, () => setKbOpen(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  useEffect(() => {
    getStore(FAV_KEY).then((v) => {
      try {
        if (v) setFavEmojis(JSON.parse(v));
      } catch {}
    });
    getStore(SAVED_KEY).then((v) => {
      try {
        if (v) setSavedStickers(JSON.parse(v));
      } catch {}
    });
  }, []);

  useEffect(() => {
    if (editingMessage) {
      setText(editingMessage.text || '');
      mainInputRef.current?.focus();
    } else {
      setText(drafts.get(draftKey) || '');
    }
  }, [editingMessage, drafts, draftKey]);

  // A draft belongs to this account and conversation for the lifetime of
  // the inbox. Never persist private messages in device preferences.
  useEffect(() => {
    if (editingMessage) return;
    if (text) drafts.set(draftKey, text);
    else drafts.delete(draftKey);
  }, [text, draftKey, drafts, editingMessage]);

  // RN Web reports the textarea's current height as a minimum content
  // height. Measure at zero so removing lines also shrinks the composer.
  React.useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    const field = mainInputRef.current as unknown as HTMLTextAreaElement | null;
    if (!field) return;
    field.style.height = '0px';
    const height = Math.min(MAX_TEXTAREA_HEIGHT, Math.max(36, field.scrollHeight));
    field.style.height = height + 'px';
    setInputHeight(height);
  }, [text]);

  // ─── Favourites (LoudaApp.jsx:3238-3261) ───
  const toggleFavEmoji = (emoji: string) => {
    setFavEmojis((prev) => {
      const next = prev.includes(emoji)
        ? prev.filter((e) => e !== emoji)
        : [emoji, ...prev].slice(0, 30);
      setStore(FAV_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const saveSticker = (sticker: any) => {
    setSavedStickers((prev) => {
      if (prev.find((s) => s.id === sticker.id)) return prev;
      const next = [sticker, ...prev];
      setStore(SAVED_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const removeSavedSticker = (id: string) => {
    setSavedStickers((prev) => {
      const next = prev.filter((s) => s.id !== id);
      setStore(SAVED_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  // ─── Filtered emojis (LoudaApp.jsx:3264-3274) ───
  const filteredEmojis = useMemo(() => {
    if (emojiSearch.trim()) {
      const q = emojiSearch.toLowerCase();
      return ALL_EMOJIS.filter(
        (e) => e.name.includes(q) || e.tags.some((t) => t.includes(q)),
      );
    }
    if (activeCategory === -1)
      return ALL_EMOJIS.filter((e) => favEmojis.includes(e.emoji));
    return ALL_EMOJIS.slice(
      EMOJI_CATEGORIES[activeCategory].range[0],
      EMOJI_CATEGORIES[activeCategory].range[1] + 1,
    );
  }, [emojiSearch, activeCategory, favEmojis]);

  // ─── Stickers (LoudaApp.jsx:3277-3316) ───
  const searchStickers = useCallback(async (q = '') => {
    const query = q.trim();
    if (stickerCache.current[query]) {
      setStickerResults(stickerCache.current[query]);
      setImagesLoadedCount(0);
      setIsWaitingForImages(stickerCache.current[query].length > 0);
      return;
    }
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    setStickerLoading(true);
    setImagesLoadedCount(0);
    setIsWaitingForImages(false);
    try {
      const endpoint = query
        ? `${GIPHY_API_BASE}/search?api_key=${GIPHY_API_KEY}&q=${encodeURIComponent(query)}&limit=24&rating=g&lang=en`
        : `${GIPHY_API_BASE}/trending?api_key=${GIPHY_API_KEY}&limit=24&rating=g`;
      const res = await fetch(endpoint, { signal: abortRef.current.signal });
      const data = await res.json();
      const formatted = (data?.data || []).map((g: any) => ({
        id: g.id,
        tags: [g.title || query || 'gif'],
        url:
          g.images?.fixed_height?.url ||
          g.images?.downsized?.url ||
          g.images?.original?.url,
      }));
      stickerCache.current[query] = formatted;
      setStickerResults(formatted);
      if (formatted.length > 0) setIsWaitingForImages(true);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      const fallback = query
        ? STICKERS_DB.filter((s) =>
            s.tags.some((t) => t.includes(query.toLowerCase())),
          )
        : STICKERS_DB;
      setStickerResults(fallback);
      if (fallback.length > 0) setIsWaitingForImages(true);
    } finally {
      setStickerLoading(false);
    }
  }, []);

  useEffect(() => {
    if (pickerTab === 'sticker' && showEmojiPicker) {
      const query = stickerQuery.trim();
      if (stickerCache.current[query]) {
        searchStickers(stickerQuery);
        return;
      }
      setStickerLoading(true);
      setImagesLoadedCount(0);
      setIsWaitingForImages(false);
      const t = setTimeout(() => searchStickers(stickerQuery), 150);
      return () => clearTimeout(t);
    }
  }, [pickerTab, stickerQuery, showEmojiPicker, searchStickers]);

  const selectSticker = (sticker: any) => {
    onSend({ type: 'sticker', sticker_url: sticker.url, text: '' });
    setShowEmojiPicker(false);
  };

  // ─── Tap-to-record voice notes ───
  const showRecordHint = () => {
    setRecordHint(true);
    if (recordHintTimerRef.current) clearTimeout(recordHintTimerRef.current);
    recordHintTimerRef.current = setTimeout(() => {
      recordHintTimerRef.current = null;
      setRecordHint(false);
    }, 2600);
  };

  const startRecording = async () => {
    if (recordingRef.current || uploading) return;
    try {
      Keyboard.dismiss();
      setShowAttachMenu(false);
      setShowEmojiPicker(false);
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        loudaAlert({ title: 'Microphone required', message: 'Allow microphone access to record a voice note.' });
        return;
      }
      isCancelledRef.current = false;
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      recordingRef.current = true;
      recStartRef.current = Date.now();
      setIsRecording(true);
      setRecordingTime(0);
      haptic('light');
      timerRef.current = setInterval(() => {
        setRecordingTime(Math.floor((Date.now() - recStartRef.current) / 1000));
      }, 500);
      maxTimerRef.current = setTimeout(() => {
        if (recordingRef.current) void finishRecording(false);
      }, MAX_RECORD_MS);
    } catch (error: any) {
      recordingRef.current = false;
      setIsRecording(false);
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
      const message = error && /permission|denied/i.test(String(error.message || ''))
        ? 'Please allow microphone access in your device settings.'
        : 'Could not start voice recording. Please try again.';
      loudaAlert({ title: 'Recording unavailable', message });
    }
  };

  const finishRecording = async (cancelled = false) => {
    const started = recordingRef.current;
    recordingRef.current = false;
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    if (maxTimerRef.current) { clearTimeout(maxTimerRef.current); maxTimerRef.current = null; }
    setIsRecording(false);
    if (!started) return;
    isCancelledRef.current = cancelled;
    try {
      await recorder.stop();
    } catch {
      /* noop */
    }
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
    if (cancelled || isCancelledRef.current) {
      haptic('warning');
      return;
    }
    const uri = recorder.uri;
    const elapsedMs = Date.now() - recStartRef.current;
    const duration = Math.round(elapsedMs / 1000);
    if (!uri || elapsedMs < MIN_RECORD_MS) {
      haptic('warning');
      showRecordHint();
      return;
    }
    setUploading(true);
    try {
      const data = await uploadFile({
        uri,
        name: 'voice-note.m4a',
        type: 'audio/mp4',
        kind: 'voice',
      });
      if (!data?.url) throw new Error('Upload failed');
      const payload: any = {
        text: '',
        media: [{ type: 'voice', url: data.url, duration: duration || 0 }],
      };
      if (replyTo)
        payload.reply_to = {
          id: replyTo.id,
          text: replyTo.text,
          from: replyTo.from,
          fromName: replyTo.fromName,
        };
      haptic('success');
      onSend(payload);
      onCancelReply?.();
    } catch (err: any) {
      loudaAlert({ title: 'Error', message: err?.message || 'Upload failed' });
    } finally {
      setUploading(false);
    }
  };

  const toggleRecording = () => {
    if (uploading || startingRef.current) return;
    if (recordingRef.current) {
      void finishRecording(false);
      return;
    }
    startingRef.current = true;
    void startRecording().finally(() => {
      startingRef.current = false;
    });
  };

  // Stop a recording cleanly when the composer leaves the screen.
  useEffect(() => {
    return () => {
      if (maxTimerRef.current) clearTimeout(maxTimerRef.current);
      if (timerRef.current) clearInterval(timerRef.current);
      if (recordHintTimerRef.current) clearTimeout(recordHintTimerRef.current);
      if (recordingRef.current) {
        recordingRef.current = false;
        try { recorder.stop(); } catch {}
        void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Input handling (LoudaApp.jsx:3423-3446) ───
  const handleChange = (next: string) => {
    setText(next);
    if (next.trim() && Date.now() - lastTypingSent > 2000) {
      onTyping?.();
      setLastTypingSent(Date.now());
    }
  };

  const send = async () => {
    if (uploading || isRecording || (!text.trim() && previewMedia.length === 0)) return;
    if (editingMessage) {
      onEdit?.(editingMessage.id, text);
      setText('');
      onCancelEdit?.();
      return;
    }
    const payload: any = { text, media: previewMedia };
    if (replyTo)
      payload.reply_to = {
        id: replyTo.id,
        text: replyTo.text,
        from: replyTo.from,
        fromName: replyTo.fromName,
      };
    if (!onSend(payload)) return;
    drafts.delete(draftKey);
    haptic('light');
    setText('');
    setPreviewMedia([]);
    onCancelReply?.();
    setInputHeight(36);
  };

  // ─── Media picking (LoudaApp.jsx:3448-3493) ───
  const appendUploaded = (items: any[], limitsLeft: number) => {
    setPreviewMedia((prev) => [...prev, ...items].slice(0, limitsLeft));
    setShowAttachMenu(false);
  };

  const uploadLocal = async (assets: ImagePicker.ImagePickerAsset[]) => {
    if (!assets.length) return;
    if (previewMedia.length + assets.length > 6) {
      loudaAlert({ title: 'Notice', message: 'Maximum 6 media files allowed.' });
    }
    const room = 6 - previewMedia.length;
    let list = assets.slice(0, Math.max(0, room));
    list = list.filter((a) => {
      const isImg = (a.mimeType || '').startsWith('image/') || !a.mimeType;
      const size = (a.fileSize as number) || 0;
      const maxSize = isImg ? 20 * 1024 * 1024 : 90 * 1024 * 1024;
      if (size && size > maxSize) {
        loudaAlert({
          title: 'File Too Large',
          message: `${a.fileName || 'File'} exceeds the ${isImg ? '20MB' : '90MB'} limit.`,
        });
        return false;
      }
      return true;
    });
    if (!list.length) return;
    setUploading(true);
    try {
      const media = [];
      for (const a of list) {
        const mime = a.mimeType || '';
        const kind = mime.startsWith('image/')
          ? 'image'
          : mime.startsWith('video/')
            ? 'video'
            : 'file';
        const data = await uploadFile({
          uri: a.uri,
          name: withExtension(a.fileName, mime, a.uri),
          type: mime || (kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/octet-stream'),
          kind,
        });
        if (!data?.url) throw new Error('Upload failed');
        media.push({ type: data.type || kind, url: data.url });
      }
      appendUploaded(media, 6);
    } catch (err: any) {
      loudaAlert({ title: 'Error', message: err?.message || 'Upload failed' });
    } finally {
      setUploading(false);
    }
  };

  const pickLibrary = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      quality: 0.85,
      selectionLimit: 6,
    });
    if (!res.canceled) await uploadLocal(res.assets || []);
  };

  const takePhoto = () => {
    Keyboard.dismiss();
    setShowAttachMenu(false);
    // In-app camera (web parity: photo + video, LoudaApp.jsx:3876)
    setCameraRequest({
      mode: 'both',
      maxVideoSeconds: 60,
      onCapture: (file: any) => uploadLocal([file]),
    });
  };

  const pickFiles = async () => {
    try {
      // Photos and videos use the media library; this picker is audio-only.
      const res = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (res.canceled) return;
      const assets = (res.assets || []).map((a) => ({
        uri: a.uri,
        name: a.name,
        mimeType: a.mimeType || '',
        fileSize: a.size,
      })) as any;
      const audioAssets = assets.filter((asset: any) => asset.mimeType.startsWith('audio/'));
      if (audioAssets.length < assets.length) {
        loudaAlert({ title: 'Unsupported item', message: 'Only audio files can be attached here. Photos and videos use the media picker.' });
      }
      if (previewMedia.length + audioAssets.length > 6) {
        loudaAlert({ title: 'Notice', message: 'Maximum 6 media files allowed.' });
      }
      const room = 6 - previewMedia.length;
      const list = audioAssets.slice(0, Math.max(0, room));
      if (!list.length) return;
      setUploading(true);
      const media = [];
      for (const a of list) {
        const size = a.fileSize || 0;
        if (size && size > 90 * 1024 * 1024) {
          loudaAlert({ title: 'File Too Large', message: `${a.name} exceeds the 90MB limit.` });
          continue;
        }
        try {
          const data = await uploadFile({
            uri: a.uri,
            name: withExtension(a.name, a.mimeType, a.uri),
            type: a.mimeType || 'audio/mpeg',
            kind: 'voice',
          });
          if (!data?.url) throw new Error('Upload failed');
          media.push({ type: data.type || 'voice', url: data.url });
        } catch (err: any) {
          loudaAlert({ title: 'Error', message: err?.message || 'Upload failed' });
        }
      }
      appendUploaded(media, 6);
    } catch (err: any) {
      loudaAlert({ title: 'Error', message: err?.message || 'Failed to pick audio' });
    } finally {
      setUploading(false);
    }
  };

  const removePreview = (i: number) => {
    const item = previewMedia[i];
    if (item?.url) deleteUpload({ url: item.url }).catch(() => {});
    setPreviewMedia((prev) => prev.filter((_, idx) => idx !== i));
  };

  const hasContent = text.trim().length > 0 || previewMedia.length > 0;
  const showSend = hasContent || !!editingMessage || isRecording;
  const isTyping = text.trim().length > 0;
  const waitingForImages =
    isWaitingForImages && imagesLoadedCount < Math.min(stickerResults.length, 6);
  const stickersBusy = stickerLoading || waitingForImages;

  const openPicker = () => {
    Keyboard.dismiss();
    setShowAttachMenu(false);
    setShowEmojiPicker((v) => !v);
  };

  const accent = p.bubbleSent;

  return (
    <View
      style={[
        s.wrap,
        {
          backgroundColor: isDark ? 'rgba(24,24,27,0.97)' : 'rgba(255,255,255,0.97)',
          borderTopColor: p.borderLight,
        },
        !kbOpen && insets.bottom > 0 ? { paddingBottom: 8 + insets.bottom } : null,
      ]}
    >
      {/* ─── Emoji/Sticker Picker — anchored above ─── */}
      {showEmojiPicker && (
        <View style={[s.picker, { backgroundColor: p.card, borderColor: p.borderLight, height: 340 }]}>
          <View style={[s.pickerTabs, { borderBottomColor: p.borderLight }]}>
            {(['emoji', 'sticker'] as const).map((tab) => (
              <Ripple
                key={tab}
                style={s.pickerTab}
                onPress={() => setPickerTab(tab)}
              >
                <Text
                  style={[
                    s.pickerTabText,
                    {
                      color: pickerTab === tab ? '#10b981' : p.textMuted,
                      borderBottomWidth: pickerTab === tab ? 2 : 0,
                      borderBottomColor: '#10b981',
                    },
                  ]}
                >
                  {tab === 'emoji' ? '😀 Emoji' : '🎭 Stickers'}
                </Text>
              </Ripple>
            ))}
          </View>

          {pickerTab === 'emoji' ? (
            <View style={{ flex: 1 }}>
              <View style={s.searchRow}>
                <Icons.search size={14} color={p.textMuted} />
                <TextInput
                  value={emojiSearch}
                  onChangeText={setEmojiSearch}
                  placeholder="Search emoji…"
                  placeholderTextColor={p.textMuted}
                  style={[s.pickerSearch, { color: p.text }]}
                />
                {!!emojiSearch && (
                  <Ripple onPress={() => setEmojiSearch('')}>
                    <Text style={{ color: p.textMuted, fontSize: 12 }}>✕</Text>
                  </Ripple>
                )}
              </View>

              {!emojiSearch && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.catRow} contentContainerStyle={{ gap: 4, paddingHorizontal: 8 }}>
                  <Ripple
                    onPress={() => setActiveCategory(-1)}
                    style={[
                      s.catChip,
                      activeCategory === -1 && { backgroundColor: 'rgba(16,185,129,0.12)' },
                    ]}
                  >
                    <Text style={{ fontSize: 14, color: activeCategory === -1 ? '#047857' : p.textMuted }}>⭐</Text>
                  </Ripple>
                  {EMOJI_CATEGORIES.map((cat, i) => (
                    <Ripple
                      key={i}
                      onPress={() => setActiveCategory(i)}
                      style={[
                        s.catChip,
                        activeCategory === i && { backgroundColor: 'rgba(16,185,129,0.12)' },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          color: activeCategory === i ? '#047857' : p.textMuted,
                        }}
                        numberOfLines={1}
                      >
                        {cat.label.split(' ')[0]}
                      </Text>
                    </Ripple>
                  ))}
                </ScrollView>
              )}

              <ScrollView style={{ flex: 1 }} contentContainerStyle={s.emojiGrid} keyboardShouldPersistTaps="handled">
                {emojiSearch && (
                  <Text style={[s.resultCount, { color: p.textMuted }]}>
                    {filteredEmojis.length} result{filteredEmojis.length !== 1 ? 's' : ''}
                  </Text>
                )}
                {activeCategory === -1 && !emojiSearch && favEmojis.length === 0 && (
                  <Text style={[s.favHint, { color: p.textMuted }]}>
                    Long-press an emoji to save it here ⭐
                  </Text>
                )}
                {filteredEmojis.map((item, i) => {
                  const isFav = favEmojis.includes(item.emoji);
                  return (
                    <Ripple
                      key={i}
                      style={[s.emojiCell, isFav && { backgroundColor: 'rgba(254,243,199,0.6)' }]}
                      onPress={() => setText((prev) => prev + item.emoji)}
                      delayLongPress={600}
                      onLongPress={() => toggleFavEmoji(item.emoji)}
                    >
                      <Text style={{ fontSize: 22 }}>{item.emoji}</Text>
                      {isFav && (
                        <Text style={s.favStar}>⭐</Text>
                      )}
                    </Ripple>
                  );
                })}
              </ScrollView>
            </View>
          ) : (
            <View style={{ flex: 1 }}>
              <View style={s.searchRow}>
                <Icons.search size={14} color={p.textMuted} />
                <TextInput
                  value={stickerQuery}
                  onChangeText={setStickerQuery}
                  placeholder="Search GIF…"
                  placeholderTextColor={p.textMuted}
                  style={[s.pickerSearch, { color: p.text }]}
                />
                {!!stickerQuery && (
                  <Ripple onPress={() => setStickerQuery('')}>
                    <Text style={{ color: p.textMuted, fontSize: 12 }}>✕</Text>
                  </Ripple>
                )}
              </View>

              <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8, gap: 12 }} keyboardShouldPersistTaps="handled">
                {savedStickers.length > 0 && !stickerQuery && (
                  <View>
                    <Text style={[s.sectionLabel, { color: p.textMuted }]}>❤️ Saved</Text>
                    <View style={s.stickerGrid}>
                      {savedStickers.map((st, i) => (
                        <View key={i} style={s.stickerCellWrap}>
                          <Ripple onPress={() => selectSticker(st)} activeOpacity={0.85}>
                            <Image source={{ uri: st.url }} style={s.stickerCell} />
                          </Ripple>
                          <Ripple
                            style={s.stickerRemove}
                            onPress={() => removeSavedSticker(st.id)}
                          >
                            <Text style={{ color: '#fff', fontSize: 9 }}>✕</Text>
                          </Ripple>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                <View>
                  <View style={s.sectionHeader}>
                    <Text style={[s.sectionLabel, { color: p.textMuted }]}>
                      {stickerQuery ? '🔍 Results' : '🔥 Trending'}
                    </Text>
                    {stickersBusy && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <ActivityIndicator size="small" color="#10b981" />
                        <Text style={{ fontSize: 10, color: p.textMuted }}>
                          {stickerLoading ? 'Searching...' : 'Rendering...'}
                        </Text>
                      </View>
                    )}
                  </View>

                  {stickersBusy && stickerResults.length === 0 ? (
                    <View style={s.stickerGrid}>
                      {[...Array(8)].map((_, i) => (
                        <View
                          key={i}
                          style={[s.stickerCell, { backgroundColor: p.cardMuted }]}
                        />
                      ))}
                    </View>
                  ) : (
                    <View style={[s.stickerGrid, stickersBusy && { opacity: 0.3 }]}>
                      {stickerResults.map((st, i) => {
                        const saved = savedStickers.find((sv) => sv.id === st.id);
                        return (
                          <View key={i} style={s.stickerCellWrap}>
                            <Ripple
                              onPress={() => selectSticker(st)}
                              activeOpacity={0.85}
                            >
                              <Image
                                source={{ uri: st.url }}
                                style={s.stickerCell}
                                onLoad={() =>
                                  setImagesLoadedCount((prev) => prev + 1)
                                }
                                onError={() =>
                                  setImagesLoadedCount((prev) => prev + 1)
                                }
                              />
                            </Ripple>
                            <Ripple
                              style={[s.stickerSave, saved && { backgroundColor: '#ef4444' }]}
                              onPress={() => saveSticker(st)}
                            >
                              <Text style={{ fontSize: 10 }}>{saved ? '❤️' : '🤍'}</Text>
                            </Ripple>
                          </View>
                        );
                      })}
                    </View>
                  )}

                  {stickerResults.length === 0 && !stickerLoading && !isWaitingForImages && (
                    <Text style={[s.noResults, { color: p.textMuted }]}>No results found</Text>
                  )}
                </View>
              </ScrollView>
            </View>
          )}
        </View>
      )}

      {/* ─── Attach menu ─── */}
      {showAttachMenu && (
        <View style={[s.attachMenu, { backgroundColor: p.card, borderColor: p.borderLight }]}>
          {[
            {
              icon: <Icons.camera size={24} color="#dc2626" />,
              label: 'Camera',
              bg: '#fee2e2',
              onClick: takePhoto,
            },
            {
              icon: <Icons.image size={24} color="#db2777" />,
              label: 'Photos & Videos',
              bg: '#fce7f3',
              onClick: pickLibrary,
            },
            {
              icon: <Icons.audio size={24} color="#ea580c" />,
              label: 'Audio',
              bg: '#ffedd5',
              onClick: pickFiles,
            },
          ].map((item) => (
            <Ripple
              key={item.label}
              activeOpacity={0.8}
              onPress={() => {
                item.onClick();
                setShowAttachMenu(false);
              }}
              style={s.attachItem}
            >
              <View style={[s.attachIcon, { backgroundColor: item.bg }]}>{item.icon}</View>
              <Text style={[s.attachLabel, { color: p.textSecondary }]}>{item.label}</Text>
            </Ripple>
          ))}
        </View>
      )}

      {/* ─── Hold-to-record hint ─── */}
      {recordHint && !isRecording && (
        <View
          style={[
            s.holdHint,
            { backgroundColor: p.card, borderColor: p.borderLight },
          ]}
        >
          <Icons.mic size={13} color={p.textMuted} />
          <Text style={[s.holdHintText, { color: p.textSecondary }]}>
            Record for at least one second, then tap send.
          </Text>
        </View>
      )}

      {/* ─── Main input bar ─── */}
      <View style={s.bar}>
        {isRecording ? (
          /* Keep recording status inside the composer; send finishes the take. */
          <View
            style={[
              s.inputShell,
              s.recShell,
              { backgroundColor: p.card, borderColor: '#fecaca' },
            ]}
          >
            <View style={[s.recDot, { backgroundColor: '#ef4444' }]} />
            <Text style={[s.recTime, { color: p.text, flex: 0 }]}>
              {Math.floor(recordingTime / 60)}:
              {String(recordingTime % 60).padStart(2, '0')}
            </Text>
            <Text numberOfLines={1} style={s.recHint}>
              Tap send to finish recording
            </Text>
            <Ripple onPress={() => finishRecording(true)} style={s.recCancel}>
              <Text
                style={{
                  color: '#6b7280',
                  fontWeight: '800',
                  fontSize: 14,
                }}
              >
                Cancel
              </Text>
            </Ripple>
          </View>
        ) : (
        <View style={[s.inputShell, { backgroundColor: p.card, borderColor: p.border }]}>
          <Ripple
            onPress={() => {
              setShowEmojiPicker(false);
              setShowAttachMenu((v) => !v);
            }}
            style={s.plusBtn}
          >
            <Icons.plus
              size={22}
              color={showAttachMenu ? p.text : '#6b7280'}
              style={showAttachMenu ? { transform: [{ rotate: '45deg' }] } : undefined}
            />
          </Ripple>

          <View style={{ flex: 1, minWidth: 0 }}>
            {!!editingMessage && (
              <View style={[s.replyChip, { backgroundColor: p.cardMuted, borderLeftColor: p.accent }]}>
                <Text style={{ flex: 1, color: p.textSecondary, fontSize: 12 }}>Editing message</Text>
                <Ripple accessibilityLabel="Cancel edit" onPress={onCancelEdit} hitSlop={8}>
                  <Icons.x size={16} color={p.textSecondary} />
                </Ripple>
              </View>
            )}
            {!!replyTo && (
              <View style={[s.replyChip, { backgroundColor: p.cardMuted, borderLeftColor: p.accent }]}>
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: p.textSecondary }}>
                  Replying to {replyTo.fromName || 'message'} · {replyTo.text || 'Media'}
                </Text>
                <Ripple onPress={onCancelReply} hitSlop={6}>
                  <Text style={{ color: '#6b7280', fontSize: 12 }}>✕</Text>
                </Ripple>
              </View>
            )}

            {previewMedia.length > 0 && (
              <ScrollView horizontal style={s.previewStrip} contentContainerStyle={{ gap: 8 }}>
                {previewMedia.map((m, i) => (
                  <View key={i} style={s.previewItem}>
                    {m.type === 'image' ? (
                      <Image source={{ uri: m.url }} style={s.previewThumb} />
                    ) : (
                      <View style={[s.previewThumb, { backgroundColor: p.cardMuted, alignItems: 'center', justifyContent: 'center' }]}>
                        {m.type === 'video' ? (
                          <Icons.video size={22} color="#6b7280" />
                        ) : (
                          <Icons.mic size={22} color="#6b7280" />
                        )}
                      </View>
                    )}
                    <Ripple style={s.previewRemove} onPress={() => removePreview(i)}>
                      <Text style={{ color: '#fff', fontSize: 10 }}>✕</Text>
                    </Ripple>
                  </View>
                ))}
              </ScrollView>
            )}

            <View style={s.inputRow}>
              <Ripple accessibilityLabel="Emoji and stickers" onPress={openPicker} style={s.innerBtn}>
                <Icons.smile
                  size={22}
                  color={showEmojiPicker ? '#10b981' : '#9ca3af'}
                />
              </Ripple>
              <TextInput
                ref={mainInputRef}
                value={text}
                onChangeText={handleChange}
                onKeyPress={event => {
                  // Mobile return inserts a newline. Web keeps Shift+Enter
                  // for multiline drafts and leaves IME composition alone.
                  const key = event.nativeEvent as { key: string; shiftKey?: boolean; isComposing?: boolean };
                  if (Platform.OS === 'web' && key.key === 'Enter' && !key.shiftKey && !key.isComposing) {
                    event.preventDefault();
                    if (showSend) send();
                  }
                }}
                accessibilityLabel="Message"
                placeholder="Message"
                placeholderTextColor="#9ca3af"
                multiline
                style={[
                  s.textInput,
                  {
                    color: p.text,
                    height: Math.min(Math.max(inputHeight, 36), MAX_TEXTAREA_HEIGHT),
                  },
                ]}
                onFocus={() => {
                  setShowAttachMenu(false);
                  setShowEmojiPicker(false);
                }}
                onContentSizeChange={Platform.OS === 'web' ? undefined : (e) =>
                  setInputHeight(
                    Math.min(e.nativeEvent.contentSize.height + 4, MAX_TEXTAREA_HEIGHT),
                  )
                }
              />
              {!isTyping && !editingMessage && (
                <Ripple accessibilityLabel="Camera" onPress={takePhoto} style={s.innerBtn}>
                  <Icons.camera size={20} color="#9ca3af" />
                </Ripple>
              )}
            </View>
            </View>
          </View>
        )}
        {showSend ? (
          <Ripple
            activeOpacity={0.85}
            disabled={uploading}
            accessibilityLabel={editingMessage ? 'Save edit' : 'Send message'}
            onPress={() => isRecording ? finishRecording(false) : send()}
            style={[
              s.sendBtn,
              { backgroundColor: accent, shadowColor: accent, shadowOpacity: 0.3 },
            ]}
          >
            {uploading ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : editingMessage ? (
              <Icons.check size={20} color="#fff" />
            ) : (
              <Icons.send size={20} color="#fff" />
            )}
          </Ripple>
        ) : (
          <Ripple
            activeOpacity={0.85}
            disabled={uploading}
            accessibilityLabel="Record voice message"
            onPress={toggleRecording}
            style={[
              s.sendBtn,
              { backgroundColor: accent, shadowColor: accent, shadowOpacity: 0.3 },
            ]}
          >
            {uploading ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Icons.mic size={20} color="#fff" />
            )}
          </Ripple>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 8,
    zIndex: 20,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  holdHint: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  holdHintText: {
    fontSize: 12,
    fontWeight: '600',
  },
  inputShell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
    paddingVertical: 4,
    minWidth: 0,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  plusBtn: {
    padding: 8,
    borderRadius: 999,
    alignSelf: 'flex-end',
  },
  replyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 6,
    marginTop: 6,
    padding: 6,
    borderRadius: 8,
    borderLeftWidth: 4,
    gap: 6,
  },
  previewStrip: { maxHeight: 72, marginTop: 6, marginHorizontal: 4 },
  previewItem: { position: 'relative' },
  previewThumb: { width: 58, height: 58, borderRadius: 10 },
  previewRemove: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#1f2937',
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  innerBtn: { padding: 6, justifyContent: 'flex-end' },
  textInput: {
    flex: 1,
    fontSize: 16,
    lineHeight: 21,
    paddingHorizontal: 4,
    paddingTop: 6,
    paddingBottom: 6,
    maxHeight: MAX_TEXTAREA_HEIGHT,
    textAlignVertical: 'center',
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  picker: {
    position: 'absolute',
    bottom: '100%',
    left: 0,
    width: '100%',
    maxWidth: 380,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
    overflow: 'hidden',
    zIndex: 50,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: -4 },
    elevation: 12,
  },
  pickerTabs: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerTab: { flex: 1, alignItems: 'center', paddingVertical: 10 },
  pickerTabText: { fontSize: 14, fontWeight: '700', paddingBottom: 6 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    margin: 10,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.05)',
  },
  pickerSearch: { flex: 1, fontSize: 14, padding: 0 },
  catRow: { flexGrow: 0, marginBottom: 4 },
  catChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  emojiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 8,
    paddingBottom: 12,
  },
  emojiCell: {
    width: `${100 / 8}%`,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  favStar: { position: 'absolute', top: 2, right: 4, fontSize: 8 },
  favHint: { width: '100%', textAlign: 'center', fontSize: 14, paddingVertical: 32 },
  resultCount: { width: '100%', fontSize: 12, paddingHorizontal: 4, paddingBottom: 4 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  stickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 4,
  },
  stickerCellWrap: { position: 'relative', width: '23%' },
  stickerCell: { width: '100%', height: 64, borderRadius: 12 },
  stickerRemove: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: '#ef4444',
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickerSave: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: 'rgba(255,255,255,0.85)',
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noResults: { textAlign: 'center', fontSize: 14, paddingVertical: 24 },
  attachMenu: {
    position: 'absolute',
    bottom: '100%',
    left: 16,
    marginBottom: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    flexDirection: 'row',
    gap: 24,
    zIndex: 50,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -4 },
    elevation: 12,
  },
  attachItem: { alignItems: 'center', gap: 8, width: 68 },
  attachIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachLabel: { fontSize: 11, fontWeight: '600', textAlign: 'center' },
  // Inline recording pill (replaces the old absolute recordingBar that
  // overflowed past the home-indicator inset).
  recShell: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 12,
  },
  recDot: { width: 12, height: 12, borderRadius: 6 },
  recTime: { flex: 1, fontSize: 15, fontFamily: 'monospace', fontWeight: '600' },
  recHint: { flex: 1, fontSize: 12, marginHorizontal: 8 },
  recCancel: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 999,
  },
});
