import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import type { CallMedia } from '../callClient';

export function captureCall(kind: CallMedia) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Calls require microphone access over HTTPS.');
  return navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' ? { width: 640, height: 480, facingMode: 'user' } : false });
}
export function createCallPeer(iceServers: RTCIceServer[]) {
  return new RTCPeerConnection({ iceServers });
}

export function CallStream({ stream, video, muted }: { stream: MediaStream; video?: boolean; muted?: boolean; mirror?: boolean }) {
  const element = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    if (element.current) element.current.srcObject = stream;
  }, [stream, video]);
  return <View style={{ flex: 1 }}>
    {React.createElement(video ? 'video' : 'audio', {
      ref: element, autoPlay: true, playsInline: true, muted,
      style: { width: '100%', height: '100%', objectFit: 'cover' },
    })}
  </View>;
}
