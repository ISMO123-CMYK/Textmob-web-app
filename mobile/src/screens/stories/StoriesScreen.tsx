import { appendMedia } from '../../utils/media';
import React, { useState, useEffect } from 'react';
import {
  View, FlatList, StyleSheet,
  ActivityIndicator, Image, Modal,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { getSparksAPI, Spark } from '../../api/snaps';
import * as ImagePicker from 'expo-image-picker';
import { uploadFile } from '../../api/client';
import { timeAgo } from '../../utils/format';
import { withExtension } from '../../utils/media';
import { imageUrl } from '../../utils/cloudinary';

export default function StoriesScreen({ navigation }: { navigation: any }) {
  const { colors, isDark } = useTheme();
  const { username } = useAuth();

  const [stories, setStories] = useState<Spark[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [viewingStory, setViewingStory] = useState<Spark | null>(null);

  useEffect(() => { loadStories(); }, []);

  const loadStories = async () => {
    setLoading(true);
    const res = await getSparksAPI(username || '');
    if (res.ok && Array.isArray(res.data)) {
      // server.js:4112 stores `media` as a bare string while the type (and the
      // web client) treat it as an array — `media?.[0]` would render the first
      // character of the URL instead of the image.
      setStories(
        res.data.map((s) => {
          const raw: any = (s as any).media;
          return { ...s, media: Array.isArray(raw) ? raw : raw ? [raw] : [] };
        }),
      );
      setLoadError(null);
    } else if (!res.ok) {
      setLoadError(res.error || 'Could not load stories');
    }
    setLoading(false);
  };

  const pickMedia = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.8,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      setShowCreate(false);
      setUploading(true);
      const formData = new FormData();
      formData.append('username', username || '');
      formData.append('caption', '');
      await appendMedia(formData, 'media', {
        uri: asset.uri,
        type: asset.mimeType || 'image/jpeg',
        name: withExtension(asset.fileName, asset.mimeType, asset.uri),
      });

      const res = await uploadFile('/create-spark', formData);
      if (!res.ok) throw new Error(res.error || 'Upload failed');
      loadStories();
    } catch (err: any) {
      Alert.alert('Story', err?.message || 'Could not upload story');
    } finally {
      setUploading(false);
    }
  };

  const s = makeStyles(colors, isDark);

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: colors.background }]}>
      <View style={[s.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ripple onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
        </Ripple>
        <Text style={[s.headerTitle, { color: colors.textPrimary }]}>Stories</Text>
        <Ripple onPress={() => setShowCreate(true)}>
          <Ionicons name="add" size={24} color="#2B3EE8" />
        </Ripple>
      </View>

      {loading ? (
        <View style={s.loadingWrap}><ActivityIndicator size="large" color={colors.primary} /></View>
      ) : (
        <FlatList
          data={stories}
          keyExtractor={(_, i) => String(i)}
          numColumns={3}
          initialNumToRender={9}
          maxToRenderPerBatch={9}
          windowSize={7}
          removeClippedSubviews
          renderItem={({ item }) => (
            <Ripple style={s.storyItem} onPress={() => setViewingStory(item)}>
              {item.media?.[0] ? (
                <Image source={{ uri: imageUrl(item.media[0], 360) }} style={s.storyMedia} />
              ) : (
                <View style={[s.storyTextOnly, { backgroundColor: colors.border }]}>
                  <Text style={[s.storyUser, { color: colors.textPrimary }]}>{item.username}</Text>
                </View>
              )}
              <View style={s.storyOverlay}>
                <Text style={s.storyUserOverlay}>{item.username}</Text>
              </View>
            </Ripple>
          )}
          contentContainerStyle={{ paddingBottom: 100 }}
          ListEmptyComponent={
            <View style={s.emptyState}>
              <Ionicons name={loadError ? 'alert-circle' : 'camera'} size={40} color={colors.textSecondary} />
              <Text style={[s.emptyLabel, { color: loadError ? '#ef4444' : colors.textSecondary }]}>
                {loadError || 'No stories yet'}
              </Text>
            </View>
          }
        />
      )}

      <Modal visible={showCreate} transparent animationType="slide">
        <View style={s.modalOverlay}>
          <Ripple style={StyleSheet.absoluteFill} accessibilityLabel="Dismiss" onPress={() => setShowCreate(false)} />
          <View style={[s.modalContent, { backgroundColor: colors.card }]}>
            <Ripple style={s.createOption} onPress={pickMedia}>
              <Ionicons name="images" size={24} color={colors.textPrimary} />
              <Text style={[s.createOptionText, { color: colors.textPrimary }]}>Upload Photo/Video</Text>
            </Ripple>
          </View>
        </View>
      </Modal>

      <Modal visible={!!viewingStory} transparent animationType="fade">
        <View style={s.viewerOverlay}>
          <Ripple style={s.viewerClose} onPress={() => setViewingStory(null)}>
            <Ionicons name="close" size={24} color="#fff" />
          </Ripple>
          {viewingStory?.media?.[0] && (
            <Image source={{ uri: viewingStory.media[0] }} style={s.viewerMedia} resizeMode="contain" />
          )}
          <Text style={s.viewerUser}>@{viewingStory?.username}</Text>
        </View>
      </Modal>

      {uploading && (
        <View style={s.uploadingOverlay}>
          <ActivityIndicator size="large" color="#fff" />
          <Text style={{ color: '#fff', marginTop: 8 }}>Uploading story...</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const makeStyles = (colors: any, isDark: boolean) => StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 52,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { fontSize: 18, fontWeight: '700' },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  storyItem: { flex: 1, aspectRatio: 0.75, margin: 2, borderRadius: 8, overflow: 'hidden' },
  storyMedia: { width: '100%', height: '100%' },
  storyTextOnly: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 8 },
  storyUser: { fontSize: 12, fontWeight: '600' },
  storyOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 6,
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  storyUserOverlay: { color: '#fff', fontSize: 10, fontWeight: '600' },
  emptyState: { alignItems: 'center', paddingTop: 100 },
  emptyLabel: { fontSize: 14, marginTop: 8 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 40,
  },
  createOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 12,
  },
  createOptionText: { fontSize: 16, fontWeight: '600' },
  viewerOverlay: {
    flex: 1,
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerClose: { position: 'absolute', top: 60, right: 20, zIndex: 10, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  viewerMedia: { width: '100%', height: '80%' },
  viewerUser: { color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 16 },
  uploadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
});
