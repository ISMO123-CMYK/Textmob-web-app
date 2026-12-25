import { createServer } from 'node:http';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Server } from 'socket.io';

function readIdentity(token, secret) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  const [claims, signature, extra] = token.split('.');
  if (!claims || !signature || extra !== undefined) return null;
  const expected = createHmac('sha256', secret).update(claims).digest();
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(claims, 'base64url').toString());
    return ['louda-calls', 'louda-call-invite'].includes(data.aud) && typeof data.sub === 'string' && Number.isFinite(data.exp) && data.exp > Date.now() ? data : null;
  } catch { return null; }
}

export function createCallService({ secret, origins, iceServers, authorize, saveLog, notifyIncoming, ringMs = 30000, connectMs = 25000 }) {
  if (!secret || secret.length < 32) throw new Error('Configure LOUDA_CALL_SECRET');
  const calls = new Map();
  const busy = new Map();
  const allowed = origin => !origin || origins.includes(origin);
  const http = createServer((req, res) => {
    const ok = req.url === '/healthz' || req.url === '/';
    res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok, service: 'louda-calls' }));
  });
  const io = new Server(http, {
    cors: { origin: (origin, cb) => cb(null, allowed(origin)) },
    allowRequest: (req, cb) => cb(null, allowed(req.headers.origin)),
    maxHttpBufferSize: 40 * 1024,
    perMessageDeflate: false,
  });

  const namespaces = [io.of('/'), io.of('/calls')];

  function emitTo(rooms, event, payload, except) {
    for (const namespace of namespaces) {
      const recipients = namespace.to(rooms);
      (except ? recipients.except(except) : recipients).emit(event, payload);
    }
  }

  async function persist(log) {
    for (const delay of [0, 500, 2000, 8000]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      try { await saveLog(log); return; } catch {}
    }
    console.error('Louda call log write failed', log.id);
  }

  function finish(call, outcome) {
    if (!calls.delete(call.id)) return;
    clearTimeout(call.timer);
    busy.delete(call.from);
    busy.delete(call.to);
    const seconds = call.startedAt ? Math.min(86400, Math.floor((Date.now() - call.startedAt) / 1000)) : 0;
    const { id, from, to, media } = call;
    emitTo([`user:${from}`, `user:${to}`], 'call:ended', { id, outcome, seconds });
    void persist({ id, from, to, media, outcome, seconds });
  }

  function authenticate(socket, next) {
    const identity = readIdentity(socket.handshake.auth?.token, secret);
    if (!identity) return next(new Error('Call session expired. Sign in again.'));
    if (identity.aud === 'louda-call-invite') {
      const call = calls.get(identity.callId);
      if (!call || call.to !== identity.sub || call.toSocket) return next(new Error('This call has ended.'));
    }
    socket.data.identity = identity;
    next();
  }

  function handleConnection(socket) {
    const { sub: user, exp, aud, callId } = socket.data.identity;
    const scoped = aud === 'louda-call-invite';
    // A notification credential can only act on its one call.
    const canAccess = id => !scoped || id === callId;
    socket.join(`user:${user}`);
    if (!scoped) socket.join(`ring:${user}`);
    const expiry = setTimeout(() => {
      const active = calls.get(callId);
      if (!scoped || !active || active.toSocket !== socket.id) socket.disconnect(true);
    }, Math.min(exp - Date.now(), 2147483647));
    const peerFor = call => call.fromSocket === socket.id ? call.toSocket : call.toSocket === socket.id ? call.fromSocket : null;
    let requestedAt = 0;
    let signalWindow = Date.now();
    let signalCount = 0;
    socket.on('call:config', (_, ack) => {
      if (typeof ack !== 'function') return;
      const call = calls.get(busy.get(user));
      const incoming = call && canAccess(call.id) && call.to === user && !call.toSocket
        ? { id: call.id, name: call.fromName, media: call.media } : null;
      ack({ iceServers: iceServers(user), incoming });
    });

    socket.on('call:start', async (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (scoped) return ack({ error: 'Enable calling before starting a call.' });
      const { to, media } = payload || {};
      if (typeof to !== 'string' || to.length > 128 || to === user || !['voice', 'video'].includes(media)) return ack({ error: 'Invalid call.' });
      const now = Date.now();
      if (now - requestedAt < 1500 || busy.has(user) || busy.has(to)) return ack({ error: 'A call is already in progress. Try again shortly.' });
      requestedAt = now;
      let names;
      try { names = await authorize(user, to); } catch { return ack({ error: 'This contact is unavailable.' }); }
      if (!socket.connected || !names?.fromName || !names?.toName || busy.has(user) || busy.has(to)) return ack({ error: 'This contact is unavailable.' });
      const call = { id: randomUUID(), from: user, to, fromSocket: socket.id, toSocket: null, media, fromName: names.fromName };
      calls.set(call.id, call);
      busy.set(user, call.id);
      busy.set(to, call.id);
      const id = call.id;
      call.timer = setTimeout(() => finish(call, 'missed'), ringMs);
      const reachable = namespaces.some(namespace => namespace.adapter.rooms.has(`ring:${to}`));
      ack({ id, name: names.toName, media, reachable: reachable || Boolean(notifyIncoming) });
      if (!reachable && !notifyIncoming) return finish(call, 'missed');
      emitTo(`ring:${to}`, 'call:incoming', { id, name: names.fromName, media });
      if (notifyIncoming) {
        const expiresAt = Date.now() + ringMs;
        const claims = Buffer.from(JSON.stringify({ aud: 'louda-call-invite', sub: to, callId: id, exp: expiresAt })).toString('base64url');
        const signature = createHmac('sha256', secret).update(claims).digest('base64url');
        void notifyIncoming({ id, to, media, fromName: names.fromName, expiresAt, token: `${claims}.${signature}` })
          .catch(() => console.warn('Could not send call notification', id));
      }
    });

    socket.on('call:answer', (payload, ack) => {
      const { id } = payload || {};
      const call = calls.get(id);
      if (!call || !canAccess(id) || call.to !== user || call.toSocket) {
        if (typeof ack === 'function') ack({ error: 'This call has ended.' });
        return;
      }
      call.toSocket = socket.id;
      clearTimeout(call.timer);
      call.timer = setTimeout(() => finish(call, 'failed'), connectMs);
      if (typeof ack === 'function') ack({ ok: true });
      emitTo(`user:${user}`, 'call:taken', { id }, socket.id);
      emitTo(call.fromSocket, 'call:accepted', { id });
    });

    socket.on('call:signal', (payload = {}) => {
      if (Date.now() - signalWindow > 10000) { signalWindow = Date.now(); signalCount = 0; }
      if (++signalCount > 256) return;
      const { id, description, candidate } = payload || {};
      const call = calls.get(id);
      if (!call || !canAccess(id) || !call.toSocket) return;
      const peer = peerFor(call);
      if (!peer) return;
      if (description && typeof description.sdp === 'string' && description.sdp.length <= 32000 &&
          description.type === (socket.id === call.fromSocket ? 'offer' : 'answer')) {
        emitTo(peer, 'call:signal', { id, description: { type: description.type, sdp: description.sdp } });
      } else if (candidate && typeof candidate.candidate === 'string' && candidate.candidate.length <= 2048) {
        emitTo(peer, 'call:signal', { id, candidate: {
          candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex,
        } });
      }
    });

    socket.on('call:connected', payload => {
      const call = calls.get(payload?.id);
      if (!call || !canAccess(call.id) || !peerFor(call) || call.startedAt) return;
      call.startedAt = Date.now();
      clearTimeout(call.timer);
      call.timer = setTimeout(() => finish(call, 'completed'), 8 * 3600000);
    });

    socket.on('call:end', (payload = {}) => {
      const call = calls.get(payload?.id);
      if (!call || !canAccess(call.id)) return;
      const incoming = !call.toSocket && call.to === user;
      if (!incoming && socket.id !== call.fromSocket && socket.id !== call.toSocket) return;
      finish(call, call.startedAt ? 'completed' : payload.failed ? 'failed' : incoming ? 'declined' : call.toSocket ? 'failed' : 'cancelled');
    });

    socket.on('disconnect', () => {
      clearTimeout(expiry);
      const call = calls.get(busy.get(user));
      if (call && (call.fromSocket === socket.id || call.toSocket === socket.id)) finish(call, call.startedAt ? 'completed' : 'failed');
    });
  }

  for (const namespace of namespaces) {
    namespace.use(authenticate);
    namespace.on('connection', handleConnection);
  }
  return { http, io };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { LOUDA_CALL_SECRET: secret, TEXTMOB_API_URL, CALL_ORIGINS, TURN_URLS, TURN_SHARED_SECRET, STUN_URL } = process.env;
  if (!TEXTMOB_API_URL || !CALL_ORIGINS) throw new Error('Configure TEXTMOB_API_URL and CALL_ORIGINS');
  if (Boolean(TURN_URLS) !== Boolean(TURN_SHARED_SECRET)) throw new Error('Configure both TURN_URLS and TURN_SHARED_SECRET');
  const internal = async (path, body) => {
    const response = await fetch(new URL(`/api/calls/internal/${path}`, TEXTMOB_API_URL), {
      method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(path === 'log' ? 12000 : 5000),
    });
    if (!response.ok) throw new Error(`Louda API ${response.status}`);
    return response.json();
  };
  const { http } = createCallService({
    secret,
    origins: [...CALL_ORIGINS.split(',').map(origin => origin.trim()), process.env.RENDER_EXTERNAL_URL].filter(Boolean),
    iceServers: user => {
      const servers = [{ urls: STUN_URL || 'stun:stun.l.google.com:19302' }];
      if (TURN_URLS && TURN_SHARED_SECRET) {
        const username = `${Math.floor(Date.now() / 1000) + 8 * 3600}:${user}`;
        const credential = createHmac('sha1', TURN_SHARED_SECRET).update(username).digest('base64');
        servers.push({ urls: TURN_URLS.split(',').map(url => url.trim()), username, credential });
      }
      return servers;
    },
    authorize: (from, to) => internal('authorize', { from, to }),
    saveLog: log => internal('log', log),
    notifyIncoming: TEXTMOB_API_URL ? async invite => {
      const response = await fetch(new URL('/api/louda/call-notify', TEXTMOB_API_URL), {
        method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        body: JSON.stringify(invite), signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) throw new Error('Call push request failed');
    } : undefined,
  });
  http.listen(process.env.PORT || 3000, '0.0.0.0');
}
