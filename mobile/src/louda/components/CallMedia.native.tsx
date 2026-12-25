import React from 'react';
import { PermissionsAndroid, Platform, StyleSheet } from 'react-native';
import type { CallMedia } from '../callClient';

function webRtc(): typeof import('react-native-webrtc') {
  try { return require('react-native-webrtc'); }
  catch { throw new Error('Install the latest Textmob build to use calling.'); }
}

export async function captureCall(kind: CallMedia) {
  const rtc = webRtc();
  if (Platform.OS === 'android') {
    const permissions = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
    if (kind === 'video') permissions.push(PermissionsAndroid.PERMISSIONS.CAMERA);
    const result = await PermissionsAndroid.requestMultiple(permissions);
    if (permissions.some(permission => result[permission] !== PermissionsAndroid.RESULTS.GRANTED)) {
      throw new Error(kind === 'video' ? 'Allow microphone and camera access to continue.' : 'Allow microphone access to continue.');
    }
  }
  return rtc.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' ? { facingMode: 'user', width: 640, height: 480 } : false });
}

export function createCallPeer(iceServers: RTCIceServer[]) {
  return new (webRtc().RTCPeerConnection)({ iceServers: iceServers as any });
}

export function CallStream({ stream, video, mirror }: { stream: any; video?: boolean; muted?: boolean; mirror?: boolean }) {
  if (!video || !stream) return null;
  const RTCView = webRtc().RTCView;
  return <RTCView streamURL={stream.toURL()} style={StyleSheet.absoluteFill} mirror={mirror} objectFit="cover" zOrder={mirror ? 1 : 0} />;
}
