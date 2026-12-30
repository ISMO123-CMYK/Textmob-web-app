export type CallContact = { id: string; name: string; username?: string; isGroup?: boolean; is_system?: string };
export type CallMedia = 'voice' | 'video';
export type CallState = {
  online: boolean;
  scoped: boolean;
  connecting: boolean;
  error: string;
  result: string;
  call: null | { id: string; name: string; media: CallMedia; phase: 'incoming' | 'dialing' | 'connecting' | 'active' };
  local: any;
  remote: any;
  muted: boolean;
  cameraOff: boolean;
};

type Options = {
  openSocket: (token: string) => any;
  capture: (media: CallMedia) => Promise<any>;
  createPeer: (iceServers: RTCIceServer[]) => any;
  onChange: (state: CallState) => void;
};

export const initialCallState: CallState = {
  online: false, scoped: false, connecting: false, error: '', result: '', call: null,
  local: null, remote: null, muted: false, cameraOff: false,
};

export function callableContacts(contacts: CallContact[], query: string) {
  const search = query.trim().toLowerCase();
  return contacts.filter(contact => contact.id && !contact.isGroup && !contact.is_system &&
    !['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'].includes(contact.id) &&
    (!search || [contact.name, contact.username].some(value => value?.toLowerCase().includes(search))));
}

export async function getCallToken(apiUrl: string, userId: string, loginSession: string) {
  const response = await fetch(`${apiUrl.replace(/\/$/, '')}/api/calls/session`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(loginSession ? {Authorization: `Bearer ${loginSession}`} : {}) }, credentials:loginSession ? 'omit' : 'include', body: JSON.stringify({ userId }),
  });
  if (response.status === 401) throw new Error('Sign in to Textmob again to use calls.');
  if (response.status === 403) throw new Error('This Louda account could not be linked to your Textmob sign-in.');
  if (response.status === 429) throw new Error('Too many attempts. Try again in a few minutes.');
  if (!response.ok) throw new Error('Calling is unavailable right now.');
  const payload = await response.json();
  if (typeof payload.token !== 'string') throw new Error('Could not connect to calling.');
  return payload.token as string;
}

export function createCallClient(options: Options) {
  let state = { ...initialCallState };
  let socket: any;
  let peer: any;
  let ice: RTCIceServer[] = [];
  let pendingCandidates: any[] = [];
  let signals = Promise.resolve();
  let currentOperation = 0;
  let lossTimer: ReturnType<typeof setTimeout> | undefined;

  function update(patch: Partial<CallState>) {
    state = { ...state, ...patch };
    options.onChange(state);
  }

  function reset(result = '') {
    currentOperation++;
    clearTimeout(lossTimer);
    if (peer) {
      const previous = peer;
      peer = null;
      previous.close();
    }
    state.local?.getTracks().forEach((track: any) => track.stop());
    pendingCandidates = [];
    signals = Promise.resolve();
    update({ call: null, local: null, remote: null, muted: false, cameraOff: false, result });
  }

  function fail(error: unknown) {
    if (state.call && socket?.connected) socket.emit('call:end', { id: state.call.id, failed: true });
    reset();
    update({ error: error instanceof Error ? error.message : 'Could not connect the call.' });
  }

  function request(event: string, payload: unknown): Promise<any> {
    const current = socket;
    if (!current?.connected) return Promise.reject(new Error('Calling is offline.'));
    return new Promise((resolve, reject) => current.timeout(9000).emit(event, payload, (error: unknown, reply: any) => {
      if (error) reject(new Error('The call server did not respond.'));
      else if (reply?.error) reject(new Error(reply.error));
      else resolve(reply);
    }));
  }

  function setupPeer(id: string) {
    const connection = options.createPeer(ice);
    peer = connection;
    for (const track of state.local.getTracks()) connection.addTrack(track, state.local);
    connection.addEventListener('icecandidate', (event: any) => {
      if (peer === connection && event.candidate) socket?.emit('call:signal', { id, candidate: event.candidate.toJSON?.() || event.candidate });
    });
    connection.addEventListener('track', (event: any) => {
      if (peer === connection && event.streams[0]) update({ remote: event.streams[0] });
    });
    const monitorConnection = () => {
      if (peer !== connection || state.call?.id !== id) return;
      const status = connection.connectionState;
      const iceStatus = connection.iceConnectionState;
      if (status === 'connected' || iceStatus === 'connected' || iceStatus === 'completed') {
        clearTimeout(lossTimer);
        if (state.call.phase !== 'active') {
          update({ call: { ...state.call, phase: 'active' } });
          socket?.emit('call:connected', { id });
        }
      } else if (status === 'failed' || iceStatus === 'failed') {
        fail(new Error('The media connection failed.'));
      } else if (status === 'disconnected' || iceStatus === 'disconnected') {
        clearTimeout(lossTimer);
        lossTimer = setTimeout(() => {
          if (peer === connection) fail(new Error('The media connection was lost.'));
        }, 7000);
      }
    };
    connection.addEventListener('connectionstatechange', monitorConnection);
    connection.addEventListener('iceconnectionstatechange', monitorConnection);
    return connection;
  }

  function connect(token: string, inviteId?: string) {
    socket?.disconnect();
    reset();
    update({ online: false, scoped: Boolean(inviteId), connecting: true, error: '' });
    const current = options.openSocket(token);
    socket = current;
    current.on('connect', async () => {
      try {
        const config = await request('call:config', null);
        if (socket !== current || !current.connected) return;
        ice = config.iceServers;
        if (inviteId && config.incoming?.id !== inviteId) {
          current.disconnect();
          update({ connecting: false, error: 'This call has ended.' });
          return;
        }
        const incoming = config.incoming && !state.call ? { ...config.incoming, phase: 'incoming' } : state.call;
        update({ online: true, connecting: false, error: '', call: incoming });
      } catch (error) {
        if (socket === current) fail(error);
      }
    });
    current.on('connect_error', (error: Error) => {
      if (socket === current) update({ online: false, connecting: false, error: error.message === 'xhr poll error' ? 'Could not reach the call server.' : error.message });
    });
    current.on('disconnect', () => {
      if (socket !== current) return;
      reset(state.call ? 'Connection lost' : '');
      update({ online: false, connecting: current.active });
    });
    current.on('call:incoming', (incoming: NonNullable<CallState['call']>) => {
      if (!state.call) update({ call: { ...incoming, phase: 'incoming' }, error: '', result: '' });
    });
    current.on('call:accepted', async ({ id }: { id: string }) => {
      if (state.call?.id !== id) return;
      update({ call: { ...state.call, phase: 'connecting' } });
      try {
        const connection = setupPeer(id);
        await connection.setLocalDescription(await connection.createOffer());
        if (peer === connection) current.emit('call:signal', { id, description: connection.localDescription });
      } catch (error) {
        if (state.call?.id === id) fail(error);
      }
    });
    current.on('call:signal', ({ id, description, candidate }: any) => {
      const connection = peer;
      if (!connection || state.call?.id !== id) return;
      signals = signals.then(async () => {
        if (peer !== connection) return;
        if (description) {
          await connection.setRemoteDescription(description);
          const queued = pendingCandidates;
          pendingCandidates = [];
          for (const item of queued) await connection.addIceCandidate(item);
          if (description.type === 'offer') {
            await connection.setLocalDescription(await connection.createAnswer());
            if (peer === connection) current.emit('call:signal', { id, description: connection.localDescription });
          }
        } else if (candidate) {
          if (connection.remoteDescription) await connection.addIceCandidate(candidate);
          else pendingCandidates.push(candidate);
        }
      }).catch(error => {
        if (peer === connection) fail(error);
      });
    });
    current.on('call:taken', ({ id }: { id: string }) => {
      if (state.call?.id === id) {
        reset('Answered on another device');
        if (inviteId) current.disconnect();
      }
    });
    current.on('call:ended', ({ id, outcome }: { id: string; outcome: string }) => {
      const result = ({ completed: 'Call ended', missed: 'No answer', declined: 'Call declined', cancelled: 'Call cancelled' } as Record<string, string>)[outcome] || 'Call could not connect';
      if (state.call?.id === id || inviteId === id) {
        if (inviteId) current.disconnect();
        reset(result);
      }
    });
  }

  async function recoverIncoming(token: string, inviteId: string) {
    if (!state.online || state.scoped) {
      connect(token, inviteId);
      return;
    }
    const current = socket;
    try {
      const config = await request('call:config', null);
      if (socket !== current || state.call) return;
      if (config.incoming?.id === inviteId) {
        update({ call: { ...config.incoming, phase: 'incoming' }, error: '', result: '' });
      } else {
        update({ error: 'This call has ended.' });
      }
    } catch {
      if (socket === current && !state.call) connect(token, inviteId);
    }
  }

  async function dial(contact: CallContact, media: CallMedia) {
    if (!state.online || state.scoped || state.call || state.local || state.connecting) return;
    const operation = ++currentOperation;
    update({ connecting: true, error: '', result: '' });
    try {
      const stream = await options.capture(media);
      if (operation !== currentOperation) { stream.getTracks().forEach((track: any) => track.stop()); return; }
      update({ local: stream });
      const ring = await request('call:start', { to: contact.id, media });
      if (operation !== currentOperation) {
        if (socket?.connected) socket.emit('call:end', { id: ring.id });
        return;
      }
      if (!ring.reachable) reset('Contact is offline');
      else update({ call: { id: ring.id, name: ring.name || contact.name, media, phase: 'dialing' } });
    } catch (error) {
      if (operation === currentOperation) fail(error);
    } finally { if (state.online) update({ connecting: false }); }
  }

  async function answer() {
    const call = state.call;
    if (!call || call.phase !== 'incoming' || state.local || state.connecting) return;
    const operation = ++currentOperation;
    update({ connecting: true });
    try {
      const stream = await options.capture(call.media);
      if (operation !== currentOperation) { stream.getTracks().forEach((track: any) => track.stop()); return; }
      update({ local: stream, call: { ...call, phase: 'connecting' } });
      setupPeer(call.id);
      await request('call:answer', { id: call.id });
    } catch (error) {
      if (operation === currentOperation) fail(error);
    } finally { if (state.online) update({ connecting: false }); }
  }

  function end() {
    if (state.call && socket?.connected) socket.emit('call:end', { id: state.call.id });
    reset();
    if (state.online) update({ connecting: false });
  }

  function disconnect() {
    const current = socket;
    socket = null;
    current?.disconnect();
    reset();
    update({ online: false, scoped: false, connecting: false, error: '' });
  }

  function toggleMute() {
    state.local?.getAudioTracks().forEach((track: any) => { track.enabled = state.muted; });
    update({ muted: !state.muted });
  }
  function toggleCamera() {
    state.local?.getVideoTracks().forEach((track: any) => { track.enabled = state.cameraOff; });
    update({ cameraOff: !state.cameraOff });
  }
  return { connect, recoverIncoming, dial, answer, end, disconnect, toggleMute, toggleCamera };
}
