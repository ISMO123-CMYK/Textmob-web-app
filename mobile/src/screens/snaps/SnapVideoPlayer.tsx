import React, { useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import { Alert } from '../../components/Alerts';

export function SnapVideoPlayer({ mediaUrl, isActive, isMuted, onDoubleTap, onToggleMute }: { onToggleMute?: () => void; mediaUrl: string; isActive: boolean; isMuted: boolean; onDoubleTap?: () => void }) {
  const player = useVideoPlayer(mediaUrl, p => {
    p.loop = true;
    p.muted = isMuted;
  });
  const video = useRef<VideoView>(null);
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const progress = useEvent(player, 'timeUpdate');
  const [trackWidth, setTrackWidth] = useState(0);
  const duration = player.duration;
  const fraction = duration > 0 ? Math.min(1, Math.max(0, (progress?.currentTime || 0) / duration)) : 0;
  const surface = useRef<View>(null);
  const startPlayback = () => {
    if (Platform.OS !== 'web') return player.play();
    // Expo's web player discards the play promise. A swipe can cancel it
    // while the media is still loading. Keep the rejection local to this view.
    const element = (surface.current as unknown as HTMLElement | null)?.querySelector('video');
    element?.play().catch(error => {
      if (error.name !== 'AbortError' && error.name !== 'NotAllowedError') {
        console.warn('Snap playback failed', error);
      }
    });
  };
  const showControls = !!onToggleMute;
  useEffect(() => {
    if (!showControls || !isActive || !isPlaying) return;
    player.timeUpdateEventInterval = 0.25;
    return () => {
      // The web implementation owns a repeating timer until explicitly stopped.
      try { player.timeUpdateEventInterval = 0; } catch { /* released native player */ }
    };
  }, [player, showControls, isActive, isPlaying]);
  const toggle = () => {
    if (!isActive) return;
    if (player.playing) { player.pause(); setIsPaused(true); }
    else { startPlayback(); setIsPaused(false); }
  };

  useEffect(() => {
    try { player.muted = isMuted; } catch (e) { /* ignore */ }
  }, [isMuted, player]);

  useEffect(() => {
    try {
      if (isActive) {
        if (!isPaused) startPlayback();
      } else {
        player.pause();
        if (!onToggleMute) setIsPaused(false);
      }
    } catch (e) { /* ignore */ }
    return () => {
      if (singleTapTimer.current) clearTimeout(singleTapTimer.current);
      try { player.pause(); } catch (e) { /* ignore */ }
    };
  }, [isActive, player]);

  const [seekIndicator, setSeekIndicator] = useState<'forward' | 'backward' | null>(null);
  const [showHeart, setShowHeart] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const lastTapRef = useRef(0);
  const singleTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') player.pause();
      else if (isActive && !isPaused) startPlayback();
    });
    return () => subscription.remove();
  }, [player, isActive, isPaused]);

  const handleCenterTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      if (singleTapTimer.current) { clearTimeout(singleTapTimer.current); singleTapTimer.current = null; }
      onDoubleTap?.();
      setShowHeart(true);
      setTimeout(() => setShowHeart(false), 600);
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
      singleTapTimer.current = setTimeout(() => {
        try {
          toggle();
        } catch (e) {}
        singleTapTimer.current = null;
      }, 300);
    }
  };

  const handleSeek = (direction: 'forward' | 'backward') => {
    try {
      const currentTime = player.currentTime || 0;
      const newTime = direction === 'forward' ? currentTime + 10 : Math.max(0, currentTime - 10);
      player.seekBy(newTime - currentTime);
      setSeekIndicator(direction);
      setTimeout(() => setSeekIndicator(null), 500);
    } catch (err) {}
  };

  return (
    <View ref={surface} style={{ flex: 1, zIndex: 0 }}>
      <VideoView ref={video} player={player} style={styles.snapVideo} surfaceType="textureView" contentFit="cover" nativeControls={false} />

      {/* Left tap area (rewind) */}
      <Ripple
        style={[styles.seekTapArea, { left: 0 }]}
        activeOpacity={1}
        onPress={() => handleSeek('backward')}
      />

      {/* Center tap area (double-tap to like) */}
      <Ripple
        style={styles.centerTapArea}
        activeOpacity={1}
        onPress={handleCenterTap}
      />

      {/* Right tap area (forward) */}
      <Ripple
        style={[styles.seekTapArea, { right: 0 }]}
        activeOpacity={1}
        onPress={() => handleSeek('forward')}
      />

      {/* Seek Feedback Indicators */}
      {seekIndicator === 'backward' && (
        <View style={[styles.seekIndicatorContainer, { left: 60 }]}>
          <Ionicons name="play-back" size={32} color="#fff" />
          <Text style={styles.seekIndicatorText}>-10s</Text>
        </View>
      )}
      {seekIndicator === 'forward' && (
        <View style={[styles.seekIndicatorContainer, { right: 60 }]}>
          <Ionicons name="play-forward" size={32} color="#fff" />
          <Text style={styles.seekIndicatorText}>+10s</Text>
        </View>
      )}

      {/* Heart animation on double tap */}
      {showHeart && (
        <View style={styles.heartOverlay} pointerEvents="none">
          <Ionicons name="heart" size={80} color="#ef4444" />
        </View>
      )}

      {onToggleMute && <View style={styles.playerBar}>
        <Ripple accessibilityLabel={isPlaying ? 'Pause' : 'Play'} style={styles.control} onPress={toggle}>
          <Ionicons name={isPlaying ? 'pause' : 'play'} color="white" size={18} />
        </Ripple>
        <Ripple accessibilityLabel="Seek" style={{ flex: 1, height: 40, justifyContent: 'center' }}
          onLayout={e => setTrackWidth(e.nativeEvent.layout.width)}
          onPress={e => {
            const native = e.nativeEvent;
            const x = Platform.OS === 'web'
              ? ((native as any).changedTouches?.[0]?.clientX ?? (native as any).clientX ?? native.pageX) - (e.currentTarget as any).getBoundingClientRect().left
              : native.locationX;
            if (trackWidth > 0 && Number.isFinite(x) && Number.isFinite(duration) && duration > 0) {
              player.currentTime = duration * Math.min(1, Math.max(0, x / trackWidth));
            }
          }}>
          <View pointerEvents="none" style={{ height: 4, borderRadius: 4, overflow: 'hidden', backgroundColor: '#ffffff55' }}>
            <View style={{ height: 4, backgroundColor: '#fff', width: `${fraction * 100}%` }} />
          </View>
        </Ripple>
        <Ripple accessibilityLabel={isMuted ? 'Unmute' : 'Mute'} style={styles.control} onPress={onToggleMute}>
          <Ionicons name={isMuted ? 'volume-mute' : 'volume-high'} color="white" size={18} />
        </Ripple>
        <Ripple accessibilityLabel="Fullscreen" style={styles.control} onPress={() => video.current?.enterFullscreen().catch(() => Alert.alert('Fullscreen unavailable'))}>
          <Ionicons name="expand" color="white" size={17} />
        </Ripple>
      </View>}

      {/* Pause overlay */}
      {isActive && isPaused && (
        <View style={styles.pauseOverlay} pointerEvents="none">
          <View style={styles.pauseIconCircle}>
            <Ionicons name={isPaused && isActive ? "play" : "pause"} size={32} color="#fff" />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  control: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  playerBar: { zIndex: 15, position: 'absolute', bottom: 4, left: 6, right: 6, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#02061766', borderRadius: 22 },
  snapVideo: { width: '100%', height: '100%' },
  seekTapArea: { position: 'absolute', top: 0, bottom: 0, width: '35%', zIndex: 5 },
  centerTapArea: { position: 'absolute', top: 0, bottom: 0, left: '35%', right: '35%', zIndex: 5 },
  seekIndicatorContainer: { position: 'absolute', top: '45%', backgroundColor: 'rgba(0,0,0,0.6)', padding: 16, borderRadius: 30, alignItems: 'center', justifyContent: 'center', zIndex: 10 },
  seekIndicatorText: { color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 4 },
  heartOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', zIndex: 10 },
  pauseOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.3)', zIndex: 10 },
  pauseIconCircle: { width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
});
