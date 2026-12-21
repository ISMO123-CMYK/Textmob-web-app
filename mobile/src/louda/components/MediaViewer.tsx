import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,

  ScrollView,
  Image,
  StyleSheet,
  useWindowDimensions,
  Modal,
  Share,
  LayoutChangeEvent,
  Animated,
  PanResponder, Platform,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import * as FileSystem from 'expo-file-system/legacy';

import { useLoudaTheme } from './primitives';
import { Icons } from '../icons';
import { shareImage } from '../../utils/shareImage';
import { AudioPlayer } from './AudioPlayer';
import { VideoPlayer } from './VideoPlayer';
import { getOptimizedMediaUrl } from '../utils';

// Port of MediaViewer (LoudaApp.jsx:308-498)
export const MediaViewer = memo(function MediaViewer({
  src,
  type,
  onClose,
  messages,
  explicitMediaList,
  onForwardMedia,
}: {
  src: string;
  type: string;
  onClose: () => void;
  messages?: any[];
  explicitMediaList?: any[];
  onForwardMedia?: (payload: any) => void;
}) {
  const { p } = useLoudaTheme();
  const { width, height } = useWindowDimensions();
  const [showUI, setShowUI] = useState(true);
  const [showMenu, setShowMenu] = useState(false);
  const [zoom, setZoom] = useState(1);
  const scrollRef = useRef<ScrollView>(null);
  const lastTapRef = useRef(0);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;

  // Drag-to-pan while zoomed (LoudaApp.jsx:310/448-459, ±300 constraints)
  const pan = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const panBase = useRef({ x: 0, y: 0 });
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        zoomRef.current > 1 && (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4),
      onPanResponderGrant: () => {
        panBase.current = {
          x: (pan.x as any)._value || 0,
          y: (pan.y as any)._value || 0,
        };
      },
      onPanResponderMove: (_, g) => {
        const clamp = (v: number) => Math.max(-300, Math.min(300, v));
        pan.x.setValue(clamp(panBase.current.x + g.dx));
        pan.y.setValue(clamp(panBase.current.y + g.dy));
      },
    }),
  ).current;

  const resetZoom = () => {
    setZoom(1);
    pan.setValue({ x: 0, y: 0 });
  };

  const mediaList = useMemo(() => {
    let allMedia: { url: string; type: string }[] = [];
    if (explicitMediaList && explicitMediaList.length > 0) {
      allMedia = explicitMediaList.map((m) => ({ url: m.url || m.src, type: m.type }));
    } else if (messages) {
      allMedia = messages
        .filter((m) => m.media && m.media.length > 0)
        .flatMap((m) => m.media.map((media: any) => ({ url: media.url, type: media.type })))
        .filter(m => m.type !== 'file' && m.type !== 'document');
    }
    if (!allMedia.find((m) => m.url === src)) allMedia.unshift({ url: src, type });
    return allMedia;
  }, [messages, src, type, explicitMediaList]);

  const [index, setIndex] = useState(() => Math.max(0, mediaList.findIndex(m => m.url === src)));
  useEffect(() => {
    const i = index;
    requestAnimationFrame(() =>
      scrollRef.current?.scrollTo({ x: i * width, animated: false }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = mediaList[index] || { url: src, type };

  const handleDoubleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      setZoom((z) => {
        const next = z === 1 ? 2 : 1;
        if (next === 1) pan.setValue({ x: 0, y: 0 });
        return next;
      });
    }
    lastTapRef.current = now;
  };

  const handleShare = async () => {
    try {
      if (current.type === 'image' || current.type?.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|avif)([?#]|$)/i.test(current.url)) {
        await shareImage(current.url);
        return;
      }
      await Share.share({
        title: 'Shared from Textmob',
        message: 'Check out this media from Textmob!\n' + current.url,
        url: current.url,
      });
    } catch (error: any) {
      if (error?.name !== 'AbortError') Alert.alert('Could not share', error.message || 'Try again.');

    }
  };

  const handleSave = async () => {
    try {
      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = current.url;
        link.download = 'textmob-media';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.click();
        return;
      }
      if (current.type === 'audio' || current.type === 'voice' || current.type === 'file' || current.type === 'document') {
        const dl = await FileSystem.downloadAsync(
          current.url,
          FileSystem.documentDirectory + `textmob_media_${Date.now()}`,
        );
        Alert.alert('Saved', `Saved to ${dl.uri}`);
        return;
      }
      const MediaLibrary: typeof import('expo-media-library') = require('expo-media-library');
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) {
        Alert.alert('Error', 'Permission to save media was denied.');
        return;
      }
      const extension = current.url.split('?')[0].match(/\.(jpg|jpeg|png|gif|webp|mov|mp4)$/i)?.[1]
        || (current.type === 'video' ? 'mp4' : 'jpg');
      const local = current.url.startsWith('file://');
      const uri = local ? current.url : FileSystem.cacheDirectory + 'textmob_' + Date.now() + '.' + extension;
      try {
        if (!local) {
          const result = await FileSystem.downloadAsync(current.url, uri);
          if (result.status !== 200) throw new Error('Download failed');
        }
        await MediaLibrary.Asset.create(uri);
      } finally {
        if (!local) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      }
      Alert.alert('Saved', 'Media saved to your gallery.');
    } catch (e) {
      Alert.alert('Error', 'Failed to save media.');
    }
  };

  const handleForward = () => {
    setShowMenu(false);
    onForwardMedia?.({
      messages: [{ text: '', media: [{ type: current.type, url: current.url }] }],
    });
  };

  const isAudio = current.type === 'audio' || current.type === 'voice';

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.root}>
        <Ripple
          activeOpacity={1}
          style={StyleSheet.absoluteFill}
          onPress={() => setShowUI((v) => !v)}
        />

        {showUI && (
          <View style={s.header} pointerEvents="box-none">
            <Ripple onPress={onClose} style={s.iconBtn}>
              <Icons.arrowLeft size={22} color="#fff" />
            </Ripple>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <Text style={s.counter}>
                {index + 1} / {mediaList.length}
              </Text>
              {!isAudio && (
                <Ripple
                  onPress={() =>
                    setZoom((z) => {
                      const next = z === 1 ? 2 : 1;
                      if (next === 1) pan.setValue({ x: 0, y: 0 });
                      return next;
                    })
                  }
                  style={s.iconBtn}
                >
                  <Icons.search size={20} color="#fff" />
                </Ripple>
              )}
              <Ripple onPress={() => setShowMenu((v) => !v)} style={s.iconBtn}>
                <Icons.more size={20} color="#fff" />
              </Ripple>
            </View>

            {showMenu && (
              <View style={[s.menu, { backgroundColor: p.card }]}>
                <Ripple
                  style={s.menuItem}
                  onPress={() => {
                    setShowMenu(false);
                    handleShare();
                  }}
                >
                  <Icons.share size={16} color={p.textMuted} />
                  <Text style={[s.menuText, { color: p.textSecondary }]}>Share</Text>
                </Ripple>
                <Ripple
                  style={s.menuItem}
                  onPress={() => {
                    setShowMenu(false);
                    handleSave();
                  }}
                >
                  <Icons.download size={16} color={p.textMuted} />
                  <Text style={[s.menuText, { color: p.textSecondary }]}>Save</Text>
                </Ripple>
                <Ripple style={s.menuItem} onPress={handleForward}>
                  <Icons.check size={16} color={p.textMuted} />
                  <Text style={[s.menuText, { color: p.textSecondary }]}>Forward</Text>
                </Ripple>
              </View>
            )}
          </View>
        )}

        <View style={s.stage}>
          <ScrollView
            ref={scrollRef}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => {
              const i = Math.round(e.nativeEvent.contentOffset.x / width);
              setIndex(Math.max(0, Math.min(mediaList.length - 1, i)));
              resetZoom();
            }}
            style={{ width, flex: 1 }}
          >
            {mediaList.map((m, i) => (
              <View key={m.url + i} style={{ width, height }}>
                <Animated.View
                  style={{
                    width,
                    height,
                    transform: [{ translateX: pan.x }, { translateY: pan.y }],
                  }}
                  {...(m.type !== 'audio' && m.type !== 'voice'
                    ? panResponder.panHandlers
                    : {})}
                >
                  {Math.abs(i - index) > 1 ? null : m.type === 'video' ? (
                    <View
                      style={{
                        width,
                        height,
                        transform: [{ scale: zoom }],
                      }}
                    >
                      {i === index && <VideoPlayer src={m.url} autoPlay style={{ width, height }} />}
                    </View>
                  ) : m.type === 'audio' || m.type === 'voice' ? (
                    <View style={s.audioCard}>
                      <View style={[s.audioCircle, { backgroundColor: p.accent }]}>
                        {m.type === 'voice' ? (
                          <Icons.mic size={34} color="#fff" />
                        ) : (
                          <Icons.audio size={34} color="#fff" />
                        )}
                      </View>
                      {i === index && <AudioPlayer src={m.url} />}
                      <Text style={s.audioLabel}>
                        {m.type === 'voice' ? 'Voice Message' : 'Audio Track'}
                      </Text>
                    </View>
                  ) : (
                    <Ripple
                      activeOpacity={1}
                      onPress={handleDoubleTap}
                      style={{ width, height, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Image
                        source={{ uri: getOptimizedMediaUrl(m.url, 'image') }}
                        style={{
                          width,
                          height,
                          transform: [{ scale: zoom }],
                        }}
                        resizeMode="contain"
                      />
                    </Ripple>
                  )}
                </Animated.View>
              </View>
            ))}
          </ScrollView>

          {showUI && index > 0 && (
            <Ripple
              style={[s.arrow, { left: 16 }]}
              onPress={() => {
                resetZoom();
                scrollRef.current?.scrollTo({ x: (index - 1) * width, animated: true });
              }}
            >
              <Icons.arrowLeft size={24} color="#fff" />
            </Ripple>
          )}
          {showUI && index < mediaList.length - 1 && (
            <Ripple
              style={[s.arrow, { right: 16 }]}
              onPress={() => {
                resetZoom();
                scrollRef.current?.scrollTo({ x: (index + 1) * width, animated: true });
              }}
            >
              <Icons.chevronRight size={24} color="#fff" />
            </Ripple>
          )}
        </View>
      </View>
    </Modal>
  );
});

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: 56,
    paddingHorizontal: 16,
    paddingBottom: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  counter: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  menu: {
    position: 'absolute',
    top: 100,
    right: 16,
    borderRadius: 16,
    paddingVertical: 8,
    minWidth: 160,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  menuText: { fontSize: 14, fontWeight: '700' },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  arrow: {
    position: 'absolute',
    top: '50%',
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  audioCard: {
    width: 300,
    alignSelf: 'center',
    marginTop: '40%',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 24,
    alignItems: 'center',
    gap: 24,
  },
  audioCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  audioLabel: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 4,
    textTransform: 'uppercase',
    opacity: 0.4,
  },
});
