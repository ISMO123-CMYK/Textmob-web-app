import { memo, useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import './voiceNote.css';

let activeAudio = null;
const time = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const VoiceNote = memo(function VoiceNote({ src }) {
  return <VoiceNotePlayback key={src} src={src} />;
});

function VoiceNotePlayback({ src }) {
  const audio = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const player = audio.current;
    return () => {
      player.pause();
      if (activeAudio === player) activeAudio = null;
    };
  }, []);

  async function toggle() {
    const player = audio.current;
    if (!player.paused) return player.pause();
    if (activeAudio !== player) activeAudio?.pause();
    activeAudio = player;
    try {
      if (failed) player.load();
      setFailed(false);
      await player.play();
    } catch (error) {
      if (error.name !== 'AbortError') setFailed(true);
    }
  }

  return (
    <div className="louda-voice-note">
      <audio ref={audio} src={src} preload="none"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { audio.current.currentTime = 0; setPosition(0); setPlaying(false); }}
        onError={() => { setFailed(true); setPlaying(false); }}
        onTimeUpdate={() => setPosition(audio.current.currentTime)}
        onDurationChange={() => setDuration(Number.isFinite(audio.current.duration) ? audio.current.duration : 0)} />
      <button type="button" aria-label={failed ? 'Retry voice note' : playing ? 'Pause voice note' : 'Play voice note'}
        onClick={toggle}>
        {playing ? <Pause size={17} /> : <Play size={17} />}
      </button>
      <input type="range" aria-label="Seek voice note"
        max={duration || 1} value={position} step={0.1} disabled={!duration}
        onChange={event => { audio.current.currentTime = Number(event.target.value); setPosition(audio.current.currentTime); }} />
      <span role={failed ? 'status' : undefined}>{failed ? 'Try again' : time(position || duration)}</span>
    </div>
  );
}
