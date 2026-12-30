import { storage } from '../../utils/storage';
import { useAuth } from '../../context/AuthContext';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, Modal, Platform, StyleSheet, TextInput, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IncomingCallAction } from '../push';
import { io } from 'socket.io-client';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import { API_BASE_URL } from '../../api/client';
import { Icons } from '../icons';
import { callableContacts, createCallClient, getCallToken, initialCallState, type CallContact, type CallMedia } from '../callClient';
import { CallStream, captureCall, createCallPeer } from './CallMedia';
import { useLoudaTheme } from './primitives';

const URL = process.env.EXPO_PUBLIC_LOUDA_CALL_URL || 'https://textmob-web-app-dxqt.onrender.com';
export type CallRequest = { contact?: CallContact; media: CallMedia };

export function CallsScreen({ userId, contacts, request, invite, close }: {
  userId: string; contacts: CallContact[]; request: CallRequest | null; invite: IncomingCallAction | null; close: () => void;
}) {
  const { p } = useLoudaTheme();
  const [state, setState] = useState(initialCallState);
  const insets = useSafeAreaInsets();
  const [minimized, setMinimized] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active' || !AppState.currentState);
  const connectedInvite = useRef<IncomingCallAction | null>(null);
  const handledInvite = useRef<IncomingCallAction | null>(null);
  const previousCall = useRef<string | null>(null);
  const mounted = useRef(false);
  const [query, setQuery] = useState('');
  const { username } = useAuth();
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [usedRequest, setUsedRequest] = useState<CallRequest | null>(null);
  const client = useMemo(() => createCallClient({
    openSocket: token => io(URL!, { auth: { token }, tryAllTransports: true }),
    capture: captureCall,
    createPeer: createCallPeer,
    onChange: setState,
  }), []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; client.disconnect(); };
  }, [client]);
  useEffect(() => {
    if (request?.contact && state.online && usedRequest !== request) {
      setUsedRequest(request);
      void client.dial(request.contact, request.media);
    }
  }, [client, request, state.online, usedRequest]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', value => setForeground(value === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!invite || !foreground || connectedInvite.current === invite) return;
    if (state.call && state.call.id !== invite.callId) return;
    connectedInvite.current = invite;
    setMinimized(false);
    if (!URL) return;
    setAuthError('');
    if (state.call?.id !== invite.callId) void client.recoverIncoming(invite.token, invite.callId);
  }, [client, foreground, invite, state.call]);

  useEffect(() => {
    if (!invite || !foreground || handledInvite.current === invite ||
        state.call?.id !== invite.callId || state.call.phase !== 'incoming') return;
    handledInvite.current = invite;
    if (invite.action === 'answer') void client.answer();
    else if (invite.action === 'decline') client.end();
  }, [client, foreground, invite, state.call]);

  useEffect(() => {
    const id = state.call?.id || previousCall.current;
    if (state.call && previousCall.current !== state.call.id) setMinimized(false);
    previousCall.current = state.call?.id ?? null;
    if (!id || Platform.OS === 'web' || state.call?.phase === 'incoming') return;
    void Notifications.getPresentedNotificationsAsync().then(items => Promise.all(items
      .filter(item => item.request.content.data?.callId === id)
      .map(item => Notifications.dismissNotificationAsync(item.request.identifier)))).catch(() => {});
  }, [state.call?.id, state.call?.phase]);

  async function connectCalls() {
    if (!userId) return;
    setBusy(true);
    setAuthError('');
    try {
      const session = JSON.parse(await storage.getSecure('textmobCallSession') || 'null');
      if (!session?.token || session.username !== username) {
        throw new Error('Sign in to Textmob again to use calls.');
      }
      const token = await getCallToken(API_BASE_URL, userId, session.token);
      if (mounted.current) client.connect(token);
    } catch (error) {
      setAuthError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (request && !invite && URL && (!state.online || state.scoped) && !state.connecting && !state.call) void connectCalls();
  }, [request, invite, userId, username, client]);

  const call = state.call;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (call?.phase !== 'active') return;
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [call?.id, call?.phase]);
  const duration = [Math.floor(elapsed / 60), elapsed % 60].map(n => String(n).padStart(2, '0')).join(':');
  const profileTitle = call?.media === 'video' ? 'Video call' : 'Voice call';
  const phase = call && { incoming: 'Incoming', dialing: 'Ringing…', connecting: 'Connecting…', active: duration }[call.phase];
  const dismiss = () => {
    if (call && call.phase !== 'incoming') { setMinimized(true); return; }
    if (invite && !call && state.connecting) client.disconnect();
    else client.end();
    close();
    setAuthError('');
  };
  const action = (label: string, run: () => void, opts?: { fill?: string; disabled?: boolean; icon?: React.ReactNode }) =>
    <Ripple accessibilityRole="button" accessibilityLabel={label} onPress={run} disabled={opts?.disabled}
      style={[s.button, { backgroundColor: opts?.fill || p.pageBg, opacity: opts?.disabled ? 0.5 : 1 }]}>
      {opts?.icon || <Text style={{ color: opts?.fill ? '#fff' : p.text, fontWeight: '700' }}>{label}</Text>}
    </Ripple>;

  function control(label: string, run: () => void, icon: 'phone' | 'video' | 'mic', fill: string, disabled = false) {
    const Glyph = Icons[icon];
    return <Ripple accessibilityLabel={label} accessibilityRole="button" disabled={disabled} onPress={run}
      style={{ alignItems: 'center', gap: 7, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center', backgroundColor: fill, transform: [{rotate: fill === '#db3645' ? '135deg' : '0deg'}] }}>
        <Glyph size={23} color={fill === 'white' ? '#102324' : 'white'} />
      </View>
      <Text style={{ color: 'white', fontSize: 12 }}>{label}</Text>
    </Ripple>;
  }

  const backgroundAudio = state.remote ? <View pointerEvents="none" style={s.hiddenAudio}><CallStream stream={state.remote} /></View> : null;
  if (!request && !call) return null;
  if (invite?.action === 'decline' && call?.phase === 'incoming' && call.id === invite.callId) return null;
  if (call && minimized) {
    return <>
      {backgroundAudio}
      <View pointerEvents="box-none" style={[s.floating, { top: insets.top + 4 }]}>
        <View style={[s.banner, { backgroundColor: p.card, borderColor: p.border }]}>
        <Ripple style={s.bannerLabel} accessibilityRole="button" accessibilityLabel="Return to call" onPress={() => setMinimized(false)}>
          <Icons.phone size={16} color={p.accent} />
          <Text numberOfLines={1} style={{ flex: 1, color: p.text, fontWeight: '700' }}>{call.name} · {phase}</Text>
        </Ripple>
        {action('End call', client.end, { fill: '#b91c1c', icon: <Icons.phone size={16} color="#fff" /> })}
      </View>
      </View>
    </>;
  }

  return <>
    {backgroundAudio}
    <Modal visible transparent animationType="fade" onRequestClose={dismiss}>
    <View style={[s.backdrop, call && { padding: 0, backgroundColor: '#0b2426' }]}>
      <View style={[s.sheet, call ? { flex: 1, maxHeight: '100%', maxWidth: 620, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 18, backgroundColor: '#0b2426' } : { backgroundColor: p.card }]}>
        <View style={s.header}>
          <Text style={[s.heading, { color: call ? '#bcdbd6' : p.text }]}>{call ? profileTitle : 'Calls'}</Text>
          {action(call && call.phase !== 'incoming' ? 'Minimize call' : 'Close calls', dismiss, { icon: call && call.phase !== 'incoming' ? <Icons.chevronDown size={18} color={p.text} /> : <Icons.x size={18} color={p.text} /> })}
        </View>
        {(authError || state.error || state.result) ? <Text accessibilityLiveRegion="polite" style={{ color: call ? "white" : p.textMuted }}>{authError || state.error || state.result}</Text> : null}
        {call ? <>
          <Text numberOfLines={1} style={{ textAlign: 'center', fontSize: 30, color: 'white', fontWeight: '600' }}>{call.name}</Text>
          <Text style={{ textAlign: 'center', fontVariant: ['tabular-nums'], color: '#c3e7df' }}>{phase}</Text>
          {call.media === 'video' && (state.local || state.remote) ? <View style={s.video}>
            {state.remote ? <CallStream stream={state.remote} video muted /> : null}
            {state.local && !state.cameraOff ? <View style={state.remote ? s.preview : StyleSheet.absoluteFill}><CallStream stream={state.local} video muted mirror /></View> : null}
          </View> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 138, height: 138, borderRadius: 69, backgroundColor: '#17685e', borderWidth: 7, borderColor: '#18413f', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: 'white', fontSize: 52 }}>{call.name.slice(0,1).toUpperCase()}</Text>
            </View>
          </View>}
          <View style={s.actions}>
            {call.phase === 'incoming'
              ? control('Answer', client.answer, 'phone', '#078866', state.connecting)
              : <>
                {control(state.muted ? 'Unmute' : 'Mute', client.toggleMute, 'mic', state.muted ? 'white' : '#344d50', !state.local)}
                {call.media === 'video' ? control(state.cameraOff ? 'Camera on' : 'Camera off', client.toggleCamera, 'video', state.cameraOff ? 'white' : '#344d50', !state.local) : null}
              </>}
            {control(call.phase === 'incoming' ? 'Decline' : 'End call', client.end, 'phone', '#db3645')}
          </View>
        </> : !URL ? <Text style={{ color: p.textMuted }}>Calling is unavailable on this server.</Text>
          : invite ? (state.connecting ? <Text style={{ color: p.textMuted }}>Opening call…</Text> : null)
          : !state.online || state.scoped ? <>
          {busy || state.connecting ? <Text style={{ color: p.textMuted }}>Connecting…</Text> :
            action('Retry connection', connectCalls, { disabled: !userId })}
        </> : <>
          <TextInput value={query} onChangeText={setQuery} accessibilityLabel="Search contacts to call" placeholder="Search contacts"
            placeholderTextColor={p.textMuted} style={[s.input, { backgroundColor: p.pageBg, color: p.text }]} />
          <FlatList keyboardShouldPersistTaps="handled" data={callableContacts(contacts, query)} keyExtractor={item => item.id}
            ListEmptyComponent={<Text style={{ color: p.textMuted }}>No contacts found.</Text>}
            renderItem={({ item }) => <View style={s.contact}>
              <Text numberOfLines={1} style={{ flex: 1, color: p.text, fontWeight: '700' }}>{item.name}</Text>
              {action(`Voice call ${item.name}`, () => client.dial(item, 'voice'), { icon: <Icons.phone size={18} color={p.accent} />, disabled: state.connecting })}
              {action(`Video call ${item.name}`, () => client.dial(item, 'video'), { icon: <Icons.video size={18} color={p.accent} />, disabled: state.connecting })}
            </View>} />
        </>}
      </View>
    </View>
    </Modal>
  </>;
}

const s = StyleSheet.create({
  hiddenAudio: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
  floating: { position: 'absolute', left: 12, right: 12, alignItems: 'center', zIndex: 1000 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 4, width: '100%', maxWidth: 360, borderWidth: 1, paddingHorizontal: 6, borderRadius: 24, elevation: 5 },
  bannerLabel: { flex: 1, minHeight: 46, paddingHorizontal: 8, alignItems: 'center', flexDirection: 'row', gap: 8 },
  backdrop: { flex: 1, padding: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { width: '100%', maxWidth: 450, maxHeight: '87%', borderRadius: 18, padding: 16, gap: 10 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heading: { fontSize: 19, fontWeight: '700' },
  actions: { flexDirection: 'row', justifyContent: 'space-evenly', flexWrap: 'wrap', gap: 8, backgroundColor: '#183537', borderRadius: 32, paddingVertical: 16 },
  button: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, paddingHorizontal: 12 },
  input: { minHeight: 44, borderRadius: 10, paddingHorizontal: 12 },
  contact: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  video: { flex: 1, backgroundColor: '#000', borderRadius: 12, overflow: 'hidden' },
  preview: { position: 'absolute', bottom: 8, right: 8, width: '25%', aspectRatio: 4 / 3, borderRadius: 6, overflow: 'hidden' },
});
