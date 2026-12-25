import React, { memo, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { createAudioPlayer, type AudioPlayer as Player } from 'expo-audio';
import { Text } from '../../components/Text';
import { useLoudaTheme } from './primitives';
import { Icons } from '../icons';

let activePlayer: Player | null = null;
const time = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const AudioPlayer = memo(function AudioPlayer({ src }: { src: string }) {
  return <VoiceNote key={src} src={src} />;
});

function VoiceNote({ src }: { src: string }) {
  const { p } = useLoudaTheme();
  const player = useRef<Player | null>(null);
  const listener = useRef<{ remove: () => void } | null>(null);
  const width = useRef(1);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  function release() {
    const current = player.current;
    player.current = null;
    if (activePlayer === current) activePlayer = null;
    listener.current?.remove();
    listener.current = null;
    current?.remove();
  }

  useEffect(() => () => release(), []);

  function toggle() {
    try {
      if (failed) release();
      if (!player.current) {
        const current = createAudioPlayer({ uri: src }, { updateInterval: 350 });
        player.current = current;
        listener.current = current.addListener('playbackStatusUpdate', status => {
          if (player.current !== current) return;
          if (status.error) {
            setPlaying(false);
            setFailed(true);
            return;
          }
          if (!status.isLoaded) return;
          setDuration(Number.isFinite(status.duration) ? status.duration : 0);
          setPosition(status.didJustFinish ? 0 : status.currentTime);
          setPlaying(status.playing && !status.didJustFinish);
          if (status.didJustFinish) void current.seekTo(0).catch(() => {});
        });
      }
      const current = player.current;
      if (current.playing) return current.pause();
      if (activePlayer !== current) activePlayer?.pause();
      activePlayer = current;
      setFailed(false);
      current.play();
    } catch {
      setPlaying(false);
      setFailed(true);
    }
  }

  return (
    <View style={s.row}>
      <Pressable style={[s.button, { backgroundColor: p.accent }]} onPress={toggle} accessibilityRole="button"
        accessibilityLabel={failed ? 'Retry voice note' : playing ? 'Pause voice note' : 'Play voice note'}>
        {playing ? <Icons.pause size={17} color="#fff" /> : <Icons.play size={17} color="#fff" />}
      </Pressable>
      <Pressable accessibilityRole="adjustable" accessibilityLabel="Seek voice note"
        onLayout={event => { width.current = event.nativeEvent.layout.width; }} style={s.seek}
        onPress={event => {
          if (!duration || !player.current) return;
          const fraction = Math.max(0, Math.min(1, event.nativeEvent.locationX / Math.max(1, width.current)));
          void player.current.seekTo(fraction * duration).catch(() => setFailed(true));
        }}>
        <View pointerEvents="none" style={[s.track, { backgroundColor: p.textMuted + '40' }]}>
          <View style={[s.track, { width: `${duration ? Math.min(100, position / duration * 100) : 0}%`, backgroundColor: p.accent }]} />
        </View>
      </Pressable>
      <Text numberOfLines={1} style={{ color: failed ? p.danger : p.textMuted, fontSize: 12 }}>
        {failed ? 'Try again' : time(position || duration)}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  row: { width: 270, maxWidth: '100%', minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  button: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  seek: { flex: 1, minWidth: 0, height: 40, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2 },
});
