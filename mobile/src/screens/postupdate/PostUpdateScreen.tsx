import React, { useState, useEffect } from 'react';
import {
  View, TextInput, StyleSheet, ActivityIndicator,
} from 'react-native';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { Alert } from '../../components/Alerts';
import { clearApiCache } from '../../api/client';
import { getPostAPI, editPostAPI } from '../../api/posts';

export default function PostUpdateScreen({ route, navigation }: any) {
  const postId = route.params?.postId || route.params?.id;
  const { colors, isDark } = useTheme();
  const { username } = useAuth();

  const [post, setPost] = useState<any>(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!postId) { setLoading(false); return; }
    getPostAPI(postId)
      .then(res => {
        if (res.ok && res.data) {
          setPost(res.data);
          setText(res.data.text || '');
          setTitle(res.data.title || '');
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [postId]);

  async function handleSave() {
    if (!username || !postId || !post || saving || post.username !== username) return;
    setSaving(true);
    try {
      const res = await editPostAPI(postId, username, text, title);
      if (!res.ok) throw Error(res.error || 'Try again later.');
      clearApiCache();
      navigation.replace('PostDetail', { postId });
    } catch (e: any) { Alert.alert('Changes were not saved', e.message); } finally {
      setSaving(false);
    }
  }

  const s = makeStyles(colors, isDark);

  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={[s.safe, { backgroundColor: colors.background }]}>
        <View style={{ padding: 16 }}><View style={s.skeleton} /></View>
      </SafeAreaView>
    );
  }

  if (!post || post.username !== username) return (
    <SafeAreaView style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 14, backgroundColor: colors.background }}>
      <Text style={{ color: colors.textPrimary }}>{post ? 'Only the author can edit this post.' : 'Post unavailable'}</Text>
      <Ripple style={{ padding: 16 }} onPress={() => navigation.goBack()}><Text style={{ color: colors.primary }}>Go back</Text></Ripple>
    </SafeAreaView>
  );

  return (
    <SafeAreaView edges={['top']} style={[s.safe, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[s.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ripple onPress={() => navigation.goBack()} style={s.backBtn}>
          <Ionicons name="close" size={22} color={colors.textPrimary} />
        </Ripple>
        <Text style={[s.headerTitle, { color: colors.textPrimary }]}>Edit Post</Text>
        <Ripple
          onPress={handleSave}
          disabled={saving}
          style={[s.saveBtn, { backgroundColor: '#2B3EE8', opacity: saving ? 0.5 : 1 }]}
        >
          <Text style={s.saveBtnText}>{saving ? 'Saving...' : 'Save'}</Text>
        </Ripple>
      </View>

      {/* Form */}
      <View style={s.form}>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Title"
          placeholderTextColor={colors.textSecondary}
          style={[s.titleInput, { color: colors.textPrimary, backgroundColor: isDark ? '#303030' : '#f9fafb', borderColor: colors.border }]}
        />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="What's on your mind?"
          placeholderTextColor={colors.textSecondary}
          multiline
          numberOfLines={6}
          textAlignVertical="top"
          style={[s.textInput, { color: colors.textPrimary, backgroundColor: isDark ? '#303030' : '#f9fafb', borderColor: colors.border }]}
        />
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (colors: any, isDark: boolean) => StyleSheet.create({
  safe: { flex: 1 },
  skeleton: { height: 160, backgroundColor: isDark ? '#303030' : '#f3f4f6', borderRadius: 16 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, height: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  headerTitle: { flex: 1, fontSize: 16, fontWeight: '800' },
  saveBtn: { paddingHorizontal: 16, paddingVertical: 7, borderRadius: 20 },
  saveBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  form: { padding: 16, gap: 12 },
  titleInput: {
    width: '100%', paddingHorizontal: 14, paddingVertical: 12,
    borderRadius: 16, fontSize: 14, fontWeight: '700',
    borderWidth: 1,
  },
  textInput: {
    width: '100%', paddingHorizontal: 14, paddingVertical: 12,
    borderRadius: 16, fontSize: 14, minHeight: 160,
    borderWidth: 1,
  },
});
