import { apiFetch } from '../config/api';

/**
 * Measure live acoustic features (energy, brightness, estimated BPM) from an
 * HTMLMediaElement (<video> or <audio>) using Web Audio API when permitted,
 * with graceful fallback if cross-origin media prevents sample access.
 */
export async function measureMediaAcoustics(mediaEl, sampleMs = 900) {
  const result = { bpm: 0, energy: 0, brightness: 0, sampled: false };
  if (!mediaEl || typeof window === 'undefined') return result;

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return result;
    const stream = mediaEl.captureStream?.() || mediaEl.mozCaptureStream?.();
    if (!stream || stream.getAudioTracks().length === 0) return result;

    const ctx = new AudioCtx();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const timeData = new Uint8Array(analyser.fftSize);
    const frames = [];
    const start = performance.now();

    await new Promise((resolve) => {
      function tick() {
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(timeData);

        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeData.length);

        let weighted = 0;
        let totalMag = 0;
        for (let i = 0; i < freqData.length; i++) {
          weighted += i * freqData[i];
          totalMag += freqData[i];
        }
        const centroid = totalMag > 0 ? weighted / (totalMag * freqData.length) : 0;
        frames.push({ rms, centroid, t: performance.now() });

        if (performance.now() - start >= sampleMs) resolve();
        else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });

    try { src.disconnect(); ctx.close(); } catch {}

    if (frames.length > 0) {
      const avgEnergy = frames.reduce((a, f) => a + f.rms, 0) / frames.length;
      const avgBright = frames.reduce((a, f) => a + f.centroid, 0) / frames.length;

      // Estimate peaks for rough BPM
      let peaks = 0;
      const thresh = avgEnergy * 1.25;
      for (let i = 1; i < frames.length - 1; i++) {
        if (frames[i].rms > thresh && frames[i].rms > frames[i - 1].rms && frames[i].rms >= frames[i + 1].rms) {
          peaks++;
        }
      }
      const durationSec = Math.max(0.3, (frames[frames.length - 1].t - frames[0].t) / 1000);
      const estBpm = peaks > 0 ? Math.min(180, Math.max(65, Math.round((peaks / durationSec) * 60))) : 108;

      result.energy = Number(avgEnergy.toFixed(3));
      result.brightness = Number(avgBright.toFixed(3));
      result.bpm = estBpm;
      result.sampled = true;
    }
  } catch {
    // Fallback when media stream is cross-origin tainted or muted
  }
  return result;
}

export async function recognizeSnapMusic(mediaEl, snap = {}) {
  const acoustics = await measureMediaAcoustics(mediaEl);
  const caption = String(snap.text || snap.caption || '');
  const hashtags = (caption.match(/#[\w-]+/g) || []).map(h => h.slice(1));

  const res = await apiFetch('/api/music/recognize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...acoustics,
      caption,
      hashtags,
    }),
  });
  if (!res.ok) throw new Error('Could not recognize sound');
  return res.json();
}
