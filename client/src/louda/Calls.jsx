import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Mic, MicOff, Phone, PhoneOff, Video, VideoOff, X } from 'lucide-react';
import { io } from 'socket.io-client';
import { callableContacts, createCallClient, getCallToken, initialCallState } from '../../../mobile/src/louda/callClient';

const CALL_URL = import.meta.env.VITE_LOUDA_CALL_URL || 'https://textmob-web-app-dxqt.onrender.com';

function CallMedia({ stream, video, muted }) {
  const setMedia = element => {
    if (element && element.srcObject !== stream) element.srcObject = stream;
  };
  return video
    ? <video ref={setMedia} autoPlay playsInline muted={muted} className="h-full w-full object-cover" />
    : <audio ref={setMedia} autoPlay />;
}

export function Calls({ user, apiUrl, contacts, request, close }) {
  const [state, setState] = useState(initialCallState);
  const [minimized, setMinimized] = useState(false);
  const mounted = useRef(false);
  const [query, setQuery] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [authError, setAuthError] = useState('');
  const [errorId, setErrorId] = useState(null);
  const [unlockRequest, setUnlockRequest] = useState(null);
  const client = useMemo(() => createCallClient({
    openSocket: token => io(CALL_URL, { auth: { token }, tryAllTransports: true }),
    capture: kind => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Calls require microphone access over HTTPS.');
      return navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: kind === 'video' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false,
      });
    },
    createPeer: iceServers => new RTCPeerConnection({ iceServers }),
    onChange: setState,
  }), [user.id]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; client.disconnect(); };
  }, [client]);
  useEffect(() => { setMinimized(false); }, [state.call?.id]);
  useEffect(() => {
    if (request?.contact && state.online && unlockRequest !== request) {
      setUnlockRequest(request);
      void client.dial(request.contact, request.media);
    }
  }, [client, request, state.online, unlockRequest]);

  async function connectCalls() {
    setUnlocking(true);
    setAuthError('');
    setErrorId(request);
    try {
      const session = JSON.parse(localStorage.getItem('textmobCallSession') || 'null');
      if (!session?.token || session.username !== localStorage.getItem('currentUser')) {
        throw new Error('Sign in to Textmob again to use calls.');
      }
      const token = await getCallToken(apiUrl, user.id, session.token);
      if (mounted.current) client.connect(token);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setUnlocking(false);
    }
  }

  useEffect(() => {
    if (request && CALL_URL && !state.online && !state.connecting) void connectCalls();
  }, [request, client]);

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
  if (!request && !call) return null;
  const rows = callableContacts(contacts, query);
  const action = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-current/15 px-3 text-sm font-semibold';
  const status = call && { incoming: 'Incoming', dialing: 'Ringing…', connecting: 'Connecting…', active: duration }[call.phase];
  const remoteAudio = state.remote && <CallMedia stream={state.remote} />;
  if (call && minimized) return <>
    {remoteAudio}
    <div className="fixed left-1/2 top-3 z-[1200] flex w-[min(360px,95vw)] -translate-x-1/2 items-center gap-2 rounded-full bg-zinc-900 p-1.5 text-white shadow-lg">
      <button aria-label="Return to call" className="min-h-11 min-w-0 flex-1 truncate px-3 text-left text-sm font-semibold" onClick={() => setMinimized(false)}>
        {call.name} · {status}
      </button>
      <button className={action + ' bg-red-600 text-white'} aria-label="End call" onClick={() => client.end()}><PhoneOff size={16} /></button>
    </div>
  </>;

  return (<>
    {remoteAudio}
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/50 p-3">
      <section role="dialog" aria-modal="true" aria-label="Louda calls"
        className={call ? 'fixed inset-0 flex flex-col gap-3 overflow-y-auto bg-gradient-to-b from-teal-950 to-zinc-950 p-5 text-white sm:relative sm:h-[min(760px,94dvh)] sm:w-full sm:max-w-md sm:rounded-3xl' : "max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-4 text-zinc-900 shadow-xl dark:bg-zinc-900 dark:text-zinc-100"}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="m-0 text-lg font-semibold">{call ? (call.media === 'video' ? 'Video call' : 'Voice call') : 'Calls'}</h2>
          <button type="button" aria-label={call && call.phase !== 'incoming' ? 'Minimize call' : 'Close calls'} className={action}
            onClick={() => { if (call && call.phase !== 'incoming') setMinimized(true); else { client.end(); close(); } }}>
            {call && call.phase !== 'incoming' ? <ChevronDown size={18} /> : <X size={18} />}
          </button>
        </div>
        {(state.error || (errorId === request && authError) || state.result) && <p role="status" className="mb-3 text-sm">{state.error || (errorId === request && authError) || state.result}</p>}
        {call ? (
          <>
            <div className="text-center">
              <h3 className="m-0 break-words text-3xl font-semibold">{call.name}</h3>
              <p className="mt-2 text-sm tabular-nums text-teal-100">{status}</p>
            </div>
            {!(call.media === 'video' && (state.local || state.remote)) && (
              <div className="grid flex-1 place-items-center py-8">
                <div className="grid size-32 place-items-center rounded-full bg-teal-700 text-5xl ring-8 ring-white/5">{call.name.slice(0,1).toUpperCase()}</div>
              </div>
            )}
            {call.media === 'video' && (state.local || state.remote) && (
              <div className="relative min-h-48 flex-1 overflow-hidden rounded-3xl bg-black">
                {state.remote && <CallMedia stream={state.remote} video muted />}
                {state.local && !state.cameraOff && <div className={state.remote ? "absolute bottom-3 right-3 aspect-[3/4] w-1/4 overflow-hidden rounded-xl" : "absolute inset-0"}>
                  <CallMedia stream={state.local} video muted />
                </div>}
              </div>
            )}
            <div className="mt-auto flex flex-wrap justify-evenly gap-2 rounded-3xl bg-white/10 px-2 py-5 [&_button]:min-h-14 [&_button]:flex-col [&_button]:text-xs [&_svg]:size-5">
              {call.phase === 'incoming' ? (
                <button className={action + ' bg-emerald-600 text-white'} disabled={state.connecting} onClick={() => client.answer()}><Phone size={16} /> Answer</button>
              ) : (
                <>
                  <button className={action + (state.muted ? ' bg-white text-black' : '')} disabled={!state.local} onClick={() => client.toggleMute()}>{state.muted ? <MicOff size={16} /> : <Mic size={16} />}{state.muted ? 'Unmute' : 'Mute'}</button>
                  {call.media === 'video' && <button className={action + (state.cameraOff ? ' bg-white text-black' : '')} onClick={() => client.toggleCamera()}>{state.cameraOff ? <VideoOff size={16} /> : <Video size={16} />}{state.cameraOff ? 'Camera on' : 'Camera off'}</button>}
                </>
              )}
              <button className={action + ' bg-red-600 text-white'} onClick={() => client.end()}><PhoneOff size={16} /> {call.phase === 'incoming' ? 'Decline' : 'End call'}</button>
            </div>
          </>
        ) : !CALL_URL ? <p className="m-0 text-sm">Calling is unavailable on this server.</p> : !state.online ? (
          <div>
            {unlocking || state.connecting ? <p role="status">Connecting…</p> :
              <button className={action} onClick={connectCalls}>Retry connection</button>}
          </div>
        ) : (
          <>
            <input aria-label="Search contacts to call" placeholder="Search contacts" value={query} onChange={event => setQuery(event.target.value)}
              className="mb-3 min-h-11 w-full rounded-lg border border-current/20 bg-transparent px-3" />
            {rows.length === 0 && <p className="text-sm">No contacts found.</p>}
            <ul className="m-0 list-none p-0">
              {rows.map(contact => <li key={contact.id} className="flex items-center gap-2 border-b border-current/10 py-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{contact.name}</span>
                <button aria-label={`Voice call ${contact.name}`} disabled={state.connecting} className={action} onClick={() => client.dial(contact, 'voice')}><Phone size={16} /></button>
                <button aria-label={`Video call ${contact.name}`} disabled={state.connecting} className={action} onClick={() => client.dial(contact, 'video')}><Video size={16} /></button>
              </li>)}
            </ul>
          </>
        )}
      </section>
    </div>
  </>);
}
