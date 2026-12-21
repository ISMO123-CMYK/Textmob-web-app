import { appendMedia } from '../../utils/media';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, TextInput, StyleSheet,
  ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform,
  Image, Modal, Linking,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { createPostAPI, getPostAPI, Post } from '../../api/posts';
import { searchUsersAPI, UserProfile } from '../../api/users';
import { apiGet, apiPost, clearApiCache } from '../../api/client';
import { CATEGORIES, CATEGORY_IDS } from '../../data/categories';
import type { Category } from '../../data/categories';
import * as ImagePicker from 'expo-image-picker';
import { withExtension } from '../../utils/media';
import { useNavigation } from '@react-navigation/native';

import useProfileCache from '../../hooks/useProfileCache';
import SafeHTML from '../../components/SafeHTML';

const DEFAULT_PIC = 'https://api.dicebear.com/10.x/adventurer-neutral/png?seed=textmob&backgroundColor=18181b';

const MOODS = [
  { emoji: '😊', label: 'Happy' },
  { emoji: '😢', label: 'Sad' },
  { emoji: '🎉', label: 'Excited' },
  { emoji: '😣', label: 'Angry' },
  { emoji: '🥰', label: 'Loved' },
  { emoji: '🙏', label: 'Grateful' },
  { emoji: '😴', label: 'Tired' },
  { emoji: '😕', label: 'Confused' },
  { emoji: '😬', label: 'Nervous' },
  { emoji: '🌟', label: 'Hopeful' },
  { emoji: '🏆', label: 'Proud' },
  { emoji: '✨', label: 'Inspired' },
  { emoji: '😔', label: 'Lonely' },
  { emoji: '😓', label: 'Stressed' },
  { emoji: '😌', label: 'Relaxed' },
];

interface PollOption { id: string; text: string; }

interface LinkPreview {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  thumbnail?: string;
  site_name?: string;
  provider?: string;
  embed_url?: string;
}

export default function CreatePostScreen({ route }: { route: any }) {
  const { colors, isDark } = useTheme();
  const { username } = useAuth();
  const profile = useProfileCache(username || '');
  const navigation = useNavigation<any>();
  const quotePostId = route?.params?.quotePostId || route?.params?.quoteId;
  const sharedText = route?.params?.sharedText;
  const sharedMedia = route?.params?.sharedMedia as { uri: string; name: string; type: string }[] | undefined;

  const [text, setText] = useState(sharedText || '');
  const [step, setStep] = useState(0);
  const [prompt, setPrompt] = useState('');
  const [writing, setWriting] = useState(false);
  const limit = profile?.verified ? 10000 : 1000;
  const suggest = async () => {
    if (writing || !prompt.trim()) return;
    setWriting(true);
    const res = await apiPost('/api/plus/ai-post', { username, prompt: prompt.trim(), draft: text });
    setWriting(false);
    if (!res.ok || !res.data?.text) return Alert.alert('No suggestion available', res.error || 'Try again later.');
    setText(res.data.text.slice(0, limit));
    setPrompt('');
  };
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const inputRef = useRef<TextInput>(null);
  const [media, setMedia] = useState<string[]>(() => (sharedMedia || []).map(m => m.uri));
  const [mediaFiles, setMediaFiles] = useState<any[]>(() => (sharedMedia || []).map(m => ({ uri: m.uri, fileName: m.name || `shared_${Date.now()}`, mimeType: m.type || 'image/jpeg' })));
  const [loading, setLoading] = useState(false);
  const [mentionResults, setMentionResults] = useState<UserProfile[]>([]);
  const [showMentions, setShowMentions] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [showMoodPicker, setShowMoodPicker] = useState(false);
  const [selectedMood, setSelectedMood] = useState<{ emoji: string; label: string } | null>(null);
  const [showPollBuilder, setShowPollBuilder] = useState(false);
  const [pollOptions, setPollOptions] = useState<PollOption[]>([{ id: '1', text: '' }, { id: '2', text: '' }]);
  const [quotedPost, setQuotedPost] = useState<Post | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [postCategories, setPostCategories] = useState<string[]>([]);
  const [linkPreview, setLinkPreview] = useState<LinkPreview | null>(null);
  const [linkPreviewLoading, setLinkPreviewLoading] = useState(false);
  const [dismissedLink, setDismissedLink] = useState('');

  useEffect(() => {
    const match = String(text || '').match(/(?:https?:\/\/|www\.)[^\s<>"']+/i);
    if (!match || media.length > 0) {
      setLinkPreview(null);
      setLinkPreviewLoading(false);
      return;
    }
    let url = match[0].replace(/[),.!?]+$/, '');
    if (/^www\./i.test(url)) url = `https://${url}`;
    if (dismissedLink && url === dismissedLink) {
      setLinkPreview(null);
      setLinkPreviewLoading(false);
      return;
    }
    let active = true;
    setLinkPreviewLoading(true);
    const timer = setTimeout(() => {
      apiGet(`/url-preview?url=${encodeURIComponent(url)}`).then(res => {
        if (!active) return;
        if (res.ok && res.data && res.data.url) setLinkPreview(res.data as LinkPreview);
      }).finally(() => {
        if (active) setLinkPreviewLoading(false);
      });
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [text, media.length, dismissedLink]);
  const insertMarkdown = useCallback((before: string, after: string = '') => {
    const { start, end } = selection;
    const selected = text.slice(start, end);
    const wrapped = before + selected + after;
    const newText = text.slice(0, start) + wrapped + text.slice(end);
    setText(newText);
    if (newText.length > limit) { setText(text); return; }
    const cursor = start + wrapped.length - (selected ? 0 : after.length);
    inputRef.current?.focus();
    setSelection({ start: cursor, end: cursor });
  }, [text, selection, limit]);

  // Fetch quoted post if quotePostId is provided
  useEffect(() => {
    if (quotePostId) {
      getPostAPI(quotePostId).then(r => {
        if (r.ok && r.data) setQuotedPost(r.data);
      });
    }
  }, [quotePostId]);

  // Parse @mentions for autocomplete
  useEffect(() => {
    let current = true;
    const atMatch = text.match(/@(\w*)$/);
    if (atMatch && atMatch[1].length >= 1) {
      const q = atMatch[1];
      setMentionQuery(q);
      searchUsersAPI(q, 6).then(r => {
        if (current && r.ok && Array.isArray(r.data)) {
          setMentionResults(r.data);
          setShowMentions(true);
        }
      });
    } else {
      setShowMentions(false);
      setMentionResults([]);
    }
    return () => { current = false; };
  }, [text]);

  const selectMention = (user: UserProfile) => {
    const replace = `@${user.username} `;
    const match = text.match(/@(\w*)$/);
    if (match) {
      const before = text.slice(0, text.length - match[0].length);
      setText(before + replace);
    }
    setShowMentions(false);
  };

  const pickMedia = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      quality: 0.8,
    });
    if (!result.canceled && result.assets) {
      const uris = result.assets.map(a => a.uri);
      setMedia(prev => [...prev, ...uris]);
      setMediaFiles(prev => [...prev, ...result.assets]);
    }
  };

  const addPollOption = () => {
    if (pollOptions.length >= 6) return;
    setPollOptions(prev => [...prev, { id: String(Date.now()), text: '' }]);
  };

  const removePollOption = (id: string) => {
    if (pollOptions.length <= 2) return;
    setPollOptions(prev => prev.filter(o => o.id !== id));
  };

  const updatePollOption = (id: string, text: string) => {
    setPollOptions(prev => prev.map(o => o.id === id ? { ...o, text } : o));
  };

  const handleSubmit = async () => {
    if (!username || !canSubmit || loading) return;
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append('username', username);
      // The API rejects a falsy `text` (server.js:5480), so a media-only post
      // needs a non-empty body — the same ' ' trick snaps already use.
      formData.append('text', text.trim() || ' ');
      formData.append('content_format', 'markdown');
      formData.append('visib', 'public');
      if (quotedPost && quotePostId) formData.append('quoted_post_id', quotePostId);
      if (selectedMood) formData.append('activities', selectedMood.label + ' ' + selectedMood.emoji);

      for (const file of mediaFiles) {
        const filename = withExtension(file.fileName, file.mimeType, file.uri);
        await appendMedia(formData, 'media', { uri: file.uri, type: file.mimeType || 'image/jpeg', name: filename });
      }

      if (showPollBuilder) {
        const validOptions = pollOptions.filter(o => o.text.trim());
        if (validOptions.length >= 2) {
          // server.js:5520 only recognises a JSON `options` array of
          // {id: number, text, votes: []}. The old `type=poll` + `option_1..N`
          // fields matched nothing and the poll was saved as a plain post.
          formData.append(
            'options',
            JSON.stringify(validOptions.map((o, i) => ({ id: i + 1, text: o.text.trim(), votes: [] }))),
          );
        }
      }

      if (postCategories.length > 0) formData.append('categories', JSON.stringify(postCategories));

      const res = await createPostAPI(formData);
      if (!res.ok) throw Error(res.error || 'Please try again.');
      clearApiCache();
      navigation.popTo('MainTabs', { screen: 'Home', params: { refresh: Date.now() } });
    } catch (err: any) {
      Alert.alert('Couldn’t publish your post', err.message);
    } finally { setLoading(false); }
  };

  const s = makeStyles(colors, isDark);
  const canSubmit = !writing && text.length <= limit && (showPollBuilder
    ? pollOptions.filter(o => o.text.trim()).length >= 2
    : !!text.trim() || media.length > 0 || !!quotedPost);

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        {/* Header */}
        <View style={[s.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
          <Ripple onPress={() => navigation.goBack()} style={s.headerBtn}>
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </Ripple>
          <Text style={[s.headerTitle, { color: colors.textPrimary }]}>Create Post</Text>
          <Ripple
            style={[s.postBtn, ((step === 2 && !canSubmit) || loading) && { opacity: 0.5 }]}
            onPress={() => step === 2 ? handleSubmit() : setStep(step + 1)}
            disabled={(step === 2 && !canSubmit) || loading}
          >
            {loading ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.postBtnText}>{step === 2 ? 'Post' : 'Next'}</Text>}
          </Ripple>
        </View>

        <View style={{ flexDirection: 'row', padding: 8, gap: 6, backgroundColor: colors.card }}>
          {['Write', 'Media', 'Preview'].map((label, i) => (
            <Ripple key={label} accessibilityState={{ selected: step === i }} onPress={() => setStep(i)}
              style={{ flex: 1, paddingVertical: 12, borderRadius: 20, backgroundColor: i === step ? colors.primary : colors.track }}>
              <Text style={{ fontSize: 13, textAlign: 'center', color: i === step ? '#fff' : colors.textSecondary, fontWeight: '700' }}>{label}</Text>
            </Ripple>
          ))}
        </View>
        <ScrollView key={step} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
          {step === 0 && <>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
            <Image
              source={{ uri: profile?.profile_pic || DEFAULT_PIC }}
              style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.border }}
            />
            <View style={{ flex: 1 }}>
              {/* Mood indicator inside row header */}
              {selectedMood && (
                <Ripple accessibilityRole="link"
                  style={[s.moodBadge, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#f3f4f6', marginBottom: 8 }]}
                  onPress={() => setShowMoodPicker(true)}
                >
                  <Text style={{ fontSize: 13 }}>{selectedMood.emoji}</Text>
                  <Text style={[s.moodLabel, { color: colors.textSecondary }]}>is feeling {selectedMood.label}</Text>
                  <Ripple onPress={() => setSelectedMood(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Ionicons name="close" size={14} color={colors.textSecondary} />
                  </Ripple>
                </Ripple>
              )}

              {/* Text input */}
              <TextInput
                ref={inputRef}
                style={[s.textInput, { color: colors.textPrimary }]}
                placeholder="What's on your mind?"
                placeholderTextColor={colors.textSecondary}
                maxLength={limit}
                value={text}
                onChangeText={setText}
                onSelectionChange={e => setSelection(e.nativeEvent.selection)}
                selection={selection}
                multiline
                textAlignVertical="top"
                autoFocus
              />
            </View>
          </View>

          {/* Mention autocomplete */}
          {showMentions && mentionResults.length > 0 && (
            <View style={[s.mentionSheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {mentionResults.map(user => (
                <Ripple key={user.username} style={s.mentionRow} onPress={() => selectMention(user)}>
                  <Image source={{ uri: user.profile_pic || DEFAULT_PIC }} style={{ width: 28, height: 28, borderRadius: 14 }} />
                  <Text style={[s.mentionName, { color: colors.textPrimary }]}>@{user.username}</Text>
                  <Text style={[s.mentionFull, { color: colors.textSecondary }]}>{user.fullname}</Text>
                </Ripple>
              ))}
            </View>
          )}

          <Text style={{ color: colors.textSecondary, textAlign: 'right', fontSize: 12 }}>{text.length} / {limit}</Text>
          {/* Markdown formatting toolbar */}
          <View style={[s.mdToolbar, { borderTopColor: colors.border }]}>
            <Ripple style={s.mdBtn} onPress={() => insertMarkdown('**', '**')}>
              <Text style={[s.mdBtnText, { color: colors.textPrimary }]}>B</Text>
            </Ripple>
            <Ripple style={s.mdBtn} onPress={() => insertMarkdown('*', '*')}>
              <Text style={[s.mdBtnText, { color: colors.textPrimary, fontStyle: 'italic' }]}>I</Text>
            </Ripple>
            <Ripple style={s.mdBtn} onPress={() => insertMarkdown('~~', '~~')}>
              <Text style={[s.mdBtnText, { color: colors.textPrimary, textDecorationLine: 'line-through' }]}>S</Text>
            </Ripple>
            <Ripple style={s.mdBtn} onPress={() => insertMarkdown('`', '`')}>
              <Text style={[s.mdBtnText, { color: colors.textPrimary, fontFamily: 'monospace' }]}>{'<>'}</Text>
            </Ripple>
            <Ripple style={s.mdBtn} onPress={() => insertMarkdown('\n# ', '')}>
              <Text style={[s.mdBtnText, { color: colors.textPrimary }]}>H</Text>
            </Ripple>
            <Ripple style={s.mdBtn} onPress={() => insertMarkdown('\n> ', '')}>
              <Text style={[s.mdBtnText, { color: colors.textPrimary }]}>{'">"'}</Text>
            </Ripple>
            <Ripple style={s.mdBtn} onPress={() => insertMarkdown('\n- ', '')}>
              <Text style={[s.mdBtnText, { color: colors.textPrimary }]}>{'•'}</Text>
            </Ripple>
            <Ripple
              style={[s.mdBtn, showPreview && { backgroundColor: isDark ? 'rgba(110,124,247,0.15)' : '#EEF1FE' }]}
              onPress={() => setShowPreview(p => !p)}
            >
              <Ionicons name={showPreview ? 'eye' : 'eye-off-outline'} size={16} color={showPreview ? '#2B3EE8' : colors.textSecondary} />
            </Ripple>
          </View>

          {/* Markdown preview */}
          {showPreview && text.trim() ? (
            <View style={[s.previewCard, { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#f9fafb', borderColor: colors.border }]}>
              <Text style={[s.previewLabel, { color: colors.textSecondary }]}>Preview</Text>
              <SafeHTML text={text} style={{ fontSize: 14, lineHeight: 20, color: colors.textPrimary }} />
            </View>
          ) : null}

          {profile?.verified && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 12 }}>
            <TextInput placeholder="Ask AI to help with this draft" placeholderTextColor={colors.textSecondary} value={prompt} onChangeText={setPrompt}
              style={{ color: colors.textPrimary, flex: 1, padding: 12, borderRadius: 14, backgroundColor: colors.card, fontSize: 16 }} />
            <Ripple disabled={writing || !prompt.trim()} onPress={suggest} style={{ padding: 10 }}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>{writing ? 'Writing…' : 'Suggest'}</Text>
            </Ripple>
          </View>}
          </>}
          {step === 2 && <View style={{ padding: 18, gap: 12, backgroundColor: colors.card, borderRadius: 20, marginBottom: 16 }}>
            <Text style={{ fontWeight: '800', color: colors.textPrimary }}>@{username} · Public</Text>
            {selectedMood && <Text style={{ color: colors.textSecondary }}>Feeling {selectedMood.label} {selectedMood.emoji}</Text>}
            {!!text && <SafeHTML text={text} style={{ fontSize: 16, lineHeight: 24, color: colors.textPrimary }} />}
            {showPollBuilder && pollOptions.filter(o => o.text.trim()).map(o =>
              <Text key={o.id} style={{ padding: 12, borderRadius: 14, color: colors.primary, backgroundColor: colors.track }}>{o.text}</Text>)}
            {!canSubmit && <Text style={{ color: colors.textSecondary }}>{showPollBuilder ? 'Add at least two poll options.' : 'Write something or add media to publish.'}</Text>}
          </View>}
          {step !== 2 && <>
          {/* Actions toolbar */}
          <View style={s.toolbar}>
            <Ripple
              style={[s.toolbarItem, media.length > 0 && { backgroundColor: isDark ? 'rgba(43,62,232,0.12)' : '#EEF1FE' }]}
              onPress={pickMedia}
              disabled={showPollBuilder}
            >
              <Ionicons name="image-outline" size={20} color={showPollBuilder ? colors.border : media.length > 0 ? '#2B3EE8' : colors.textSecondary} />
              <Text style={[s.toolbarLabel, { color: showPollBuilder ? colors.border : media.length > 0 ? '#2B3EE8' : colors.textSecondary }]}>Media</Text>
            </Ripple>
            <Ripple
              style={[s.toolbarItem, selectedMood && { backgroundColor: isDark ? 'rgba(43,62,232,0.12)' : '#EEF1FE' }]}
              onPress={() => setShowMoodPicker(true)}
            >
              {selectedMood ? (
                <Text style={{ fontSize: 18 }}>{selectedMood.emoji}</Text>
              ) : (
                <Ionicons name="happy-outline" size={20} color={colors.textSecondary} />
              )}
              <Text style={[s.toolbarLabel, { color: selectedMood ? '#2B3EE8' : colors.textSecondary }]}>{selectedMood ? selectedMood.label : 'Feeling'}</Text>
            </Ripple>
            <Ripple
              style={[s.toolbarItem, showPollBuilder && { backgroundColor: isDark ? 'rgba(43,62,232,0.12)' : '#EEF1FE' }]}
              onPress={() => setShowPollBuilder(!showPollBuilder)}
              disabled={media.length > 0}
            >
              <Ionicons name="bar-chart-outline" size={20} color={media.length > 0 ? colors.border : showPollBuilder ? '#2B3EE8' : colors.textSecondary} />
              <Text style={[s.toolbarLabel, { color: media.length > 0 ? colors.border : showPollBuilder ? '#2B3EE8' : colors.textSecondary }]}>Poll</Text>
            </Ripple>
          </View>
          {/* Poll builder */}
          {showPollBuilder && (
            <View style={[s.pollSection, { borderColor: colors.border }]}>
              <Text style={[s.pollTitle, { color: colors.textSecondary }]}>Poll</Text>
              {pollOptions.map((opt) => (
                <View key={opt.id} style={s.pollRow}>
                  <TextInput
                    style={[s.pollInput, { backgroundColor: isDark ? '#303030' : '#f3f4f6', color: colors.textPrimary }]}
                    placeholder={`Option ${pollOptions.indexOf(opt) + 1}`}
                    placeholderTextColor={colors.textSecondary}
                    value={opt.text}
                    onChangeText={t => updatePollOption(opt.id, t)}
                  />
                  {pollOptions.length > 2 && (
                    <Ripple onPress={() => removePollOption(opt.id)}>
                      <Ionicons name="close-circle" size={18} color="#ef4444" />
                    </Ripple>
                  )}
                </View>
              ))}
              {pollOptions.length < 6 && (
                <Ripple style={s.addPollBtn} onPress={addPollOption}>
                  <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
                  <Text style={[s.addPollText, { color: colors.primary }]}>Add option</Text>
                </Ripple>
              )}
            </View>
          )}

          </>}
          {/* Media preview */}
          {media.length > 0 && (
            <View style={s.mediaRow}>
              {media.map((uri, i) => (
                <View key={i} style={s.mediaItem}>
                  {mediaFiles[i]?.mimeType?.startsWith('video/') ? <View style={[s.mediaPreview, { backgroundColor: colors.track, alignItems: 'center', justifyContent: 'center' }]}>
                    <Ionicons name="videocam" size={26} color={colors.primary} />
                    <Text style={{ color: colors.textSecondary, fontSize: 11 }}>Video {i + 1}</Text>
                  </View> : <Image source={{ uri }} style={s.mediaPreview} />}
                  <Ripple style={s.removeMedia} onPress={() => { setMedia(prev => prev.filter((_, idx) => idx !== i)); setMediaFiles(prev => prev.filter((_, idx) => idx !== i)); }}>
                    <Ionicons name="close" size={12} color="#fff" />
                  </Ripple>
                </View>
              ))}
            </View>
          )}

          {/* Quoted post preview */}
          {quotedPost && (
            <View style={[s.quoteCard, { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#f9fafb', borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <Image source={{ uri: DEFAULT_PIC }} style={{ width: 20, height: 20, borderRadius: 10 }} />
                <Text style={[s.quoteName, { color: colors.textPrimary }]}>{quotedPost.fullname || quotedPost.username}</Text>
              </View>
              <Text style={[s.quoteText, { color: colors.textSecondary }]} numberOfLines={2}>{quotedPost.text}</Text>
              <Ripple style={{ position: 'absolute', top: 4, right: 4 }} onPress={() => setQuotedPost(null)}>
                <Ionicons name="close" size={16} color={colors.textSecondary} />
              </Ripple>
            </View>
          )}

          {/* Link preview */}
          {media.length === 0 && (linkPreviewLoading || linkPreview) && (
            <View style={[s.linkCard, { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#f9fafb', borderColor: colors.border }]}>
              {linkPreviewLoading && !linkPreview ? (
                <View style={s.linkBody}>
                  <View style={[s.linkSkeletonLine, { backgroundColor: colors.border, width: '40%' }]} />
                  <View style={[s.linkSkeletonLine, { backgroundColor: colors.border, width: '85%', height: 12 }]} />
                  <View style={[s.linkSkeletonLine, { backgroundColor: colors.border, width: '65%' }]} />
                </View>
              ) : (
                <>
                  <Ripple
                    style={s.linkBody}
                    onPress={() => { if (linkPreview?.url) Linking.openURL(linkPreview.url).catch(() => { }); }}
                  >
                    <Text style={s.linkProvider} numberOfLines={1}>
                      {(linkPreview?.provider || linkPreview?.site_name || 'Link').toString().toUpperCase()}
                    </Text>
                    <Text style={[s.linkTitle, { color: colors.textPrimary }]} numberOfLines={2}>
                      {linkPreview?.title || linkPreview?.url}
                    </Text>
                    {!!linkPreview?.description && (
                      <Text style={[s.linkDesc, { color: colors.textSecondary }]} numberOfLines={2}>
                        {linkPreview.description}
                      </Text>
                    )}
                  </Ripple>
                  {!!(linkPreview?.image || linkPreview?.thumbnail) && (
                    <Image source={{ uri: linkPreview?.image || linkPreview?.thumbnail }} style={s.linkThumb} />
                  )}
                  <Ripple
                    style={s.linkRemove}
                    onPress={() => {
                      const match = String(text).match(/(?:https?:\/\/|www\.)[^\s<>"']+/i);
                      const url = match ? match[0].replace(/[),.!?]+$/, '').replace(/^www\./i, 'https://www.') : '';
                      setDismissedLink(url);
                      setLinkPreview(null);
                    }}
                  >
                    <Ionicons name="close" size={14} color="#fff" />
                  </Ripple>
                </>
              )}
            </View>
          )}

          {step === 1 && <>
          {/* Category picker (multi-select) */}
          {!showPollBuilder && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              <Text style={[s.sectionLabel, { color: colors.textSecondary, width: '100%', marginBottom: 4 }]}>CATEGORIES</Text>
              {CATEGORIES.map(cat => (
                <Ripple key={cat.id} onPress={() => setPostCategories(prev => prev.includes(cat.id) ? prev.filter(c => c !== cat.id) : [...prev, cat.id])}
                  style={[s.catChip, { backgroundColor: postCategories.includes(cat.id) ? cat.color + '30' : isDark ? '#303030' : '#f3f4f6' }]}>
                  <Text style={[s.catChipText, { color: postCategories.includes(cat.id) ? cat.color : colors.textSecondary }]}>{cat.name}</Text>
                </Ripple>
              ))}
            </View>
          )}

          </>}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Mood picker modal */}
      <Modal visible={showMoodPicker} transparent animationType="slide" onRequestClose={() => setShowMoodPicker(false)}>
        <View style={s.moodOverlay}>
          <Ripple style={StyleSheet.absoluteFill} accessibilityLabel="Dismiss" onPress={() => setShowMoodPicker(false)} />
          <View style={[s.moodSheet, { backgroundColor: colors.card }]}>
            <View style={s.moodHandle} />
            <Text style={[s.moodSheetTitle, { color: colors.textSecondary }]}>How are you feeling?</Text>
            <View style={s.moodGrid}>
              {MOODS.map(m => (
                <Ripple key={m.label} style={[s.moodItem, selectedMood?.label === m.label && { backgroundColor: colors.primary + '20' }]} onPress={() => { setSelectedMood(m); setShowMoodPicker(false); }}>
                  <Text style={{ fontSize: 28 }}>{m.emoji}</Text>
                  <Text style={[s.moodItemLabel, { color: colors.textSecondary }]}>{m.label}</Text>
                </Ripple>
              ))}
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const makeStyles = (colors: any, isDark: boolean) => StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    height: 52, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 16, fontWeight: '700' },
  postBtn: { backgroundColor: '#2B3EE8', paddingHorizontal: 20, paddingVertical: 8, borderRadius: 20 },
  postBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  moodBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16, alignSelf: 'flex-start', marginBottom: 8 },
  moodLabel: { fontSize: 12, fontWeight: '600' },
  textInput: { fontSize: 16, lineHeight: 24, minHeight: 160, paddingVertical: 4, paddingHorizontal: 4, marginBottom: 12 },
  mentionSheet: { borderRadius: 12, borderWidth: 1, marginBottom: 12, maxHeight: 200 },
  mentionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10 },
  mentionName: { fontSize: 13, fontWeight: '600' },
  mentionFull: { fontSize: 11, flex: 1 },
  mediaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  mediaItem: { position: 'relative', width: 80, height: 80, borderRadius: 8, overflow: 'hidden' },
  mediaPreview: { width: '100%', height: '100%' },
  removeMedia: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  quoteCard: { borderRadius: 12, borderWidth: 1, padding: 12, marginBottom: 12, position: 'relative' },
  quoteName: { fontSize: 12, fontWeight: '700' },
  quoteText: { fontSize: 12, lineHeight: 16 },
  linkCard: { flexDirection: 'row', alignItems: 'stretch', borderRadius: 12, borderWidth: 1, marginBottom: 12, overflow: 'hidden', position: 'relative' },
  linkBody: { flex: 1, padding: 12, paddingRight: 28 },
  linkProvider: { fontSize: 9, fontWeight: '800', letterSpacing: 0.8, color: '#2B3EE8', marginBottom: 4 },
  linkTitle: { fontSize: 13, fontWeight: '700', lineHeight: 17 },
  linkDesc: { fontSize: 11, lineHeight: 15, marginTop: 3 },
  linkThumb: { width: 92, height: 92, backgroundColor: '#e5e7eb' },
  linkRemove: { position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  linkSkeletonLine: { height: 9, borderRadius: 5, marginBottom: 6 },
  pollSection: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 12 },
  pollTitle: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 },
  pollRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  pollInput: { flex: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 13 },
  addPollBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  addPollText: { fontSize: 13, fontWeight: '600' },
  sectionLabel: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1 },
  catChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  catChipText: { fontSize: 12, fontWeight: '600' },
  mdToolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, marginTop: 8 },
  mdBtn: { width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  mdBtnText: { fontSize: 13, fontWeight: '700' },
  previewCard: { borderRadius: 12, borderWidth: 1, padding: 12, marginTop: 8, marginBottom: 8 },
  previewLabel: { fontSize: 9, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  toolbar: { flexDirection: 'row', gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 12, marginTop: 8 },
  toolbarItem: { flexDirection: 'column', alignItems: 'center', gap: 2, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  toolbarLabel: { fontSize: 9, fontWeight: '700' },
  moodOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  moodSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 40 },
  moodHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: '#d1d5db', alignSelf: 'center', marginBottom: 16 },
  moodSheetTitle: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1.2, textAlign: 'center', marginBottom: 16 },
  moodGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12 },
  moodItem: { alignItems: 'center', padding: 10, borderRadius: 14, width: '23%' },
  moodItemLabel: { fontSize: 10, fontWeight: '600', marginTop: 2 },
});
