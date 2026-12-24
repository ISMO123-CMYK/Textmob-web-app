import React, { useState, useCallback } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { apiPost } from '../../api/client';
import PostResults, { normalizeResult } from '../../components/PostResults';
import type { Post } from '../../api/posts';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useAuth } from '../../context/AuthContext';

export default function SavedPostsScreen() {
  const { username } = useAuth();
  const SAVED_KEY = 'textmob_saved_posts:' + username;
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const { colors } = useTheme();
  const navigation = useNavigation<any>();
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    let cancelled = false;
    setFailed(false);
    setLoading(true);
    async function load() {
      const raw = await AsyncStorage.getItem(SAVED_KEY);
      const ids = JSON.parse(raw || '[]');
      if (!Array.isArray(ids) || !ids.length) return [];
      const res = await apiPost('/get-posts-by-ids', { ids: ids.map(String), lite: 1 });
      if (!res.ok || !Array.isArray(res.data)) throw new Error('Unavailable');
      return res.data.map(normalizeResult);
    }
    load().then(items => {
      if (!cancelled) { setPosts(items); setLoading(false); }
    }).catch(() => {
      if (!cancelled) { setFailed(true); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, [SAVED_KEY, attempt]));

  const removeSaved = useCallback(async (postId: string) => {
    try {
      const raw = await AsyncStorage.getItem(SAVED_KEY);
      let ids: string[] = raw ? JSON.parse(raw) : [];
      ids = ids.filter(id => String(id) !== String(postId));
      await AsyncStorage.setItem(SAVED_KEY, JSON.stringify(ids));
      setPosts(prev => prev.filter(p => String(p.id) !== String(postId)));
    } catch {}
  }, [SAVED_KEY]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <Ripple accessibilityLabel="Back" onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Ripple>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Saved</Text>
        <View style={{ width: 32 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : failed ? (
        <View style={styles.center}>
          <Text style={[styles.emptyText, { color: colors.textPrimary }]}>Couldn’t load saved items</Text>
          <Ripple onPress={() => retry(n => n + 1)} style={{ padding: 14 }}>
            <Text style={{ color: colors.primary }}>Try again</Text>
          </Ripple>
        </View>
      ) : posts.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="bookmark-outline" size={48} color={colors.textSecondary} />
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No saved posts or snaps yet</Text>
          <Text style={[styles.emptySub, { color: colors.textSecondary }]}>Tap the bookmark icon on a post or snap to save it here</Text>
        </View>
      ) : (
        <PostResults posts={posts} style={styles.list} remove={removeSaved} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1,
  },
  backBtn: { padding: 4 },
  headerTitle: { fontSize: 16, fontWeight: '700' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  list: { padding: 16, gap: 12 },
  emptyText: { fontSize: 15, fontWeight: '600', marginTop: 8 },
  emptySub: { fontSize: 12, marginTop: 2 },
});
