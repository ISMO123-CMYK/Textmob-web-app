import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { createCallService } from './server.mjs';

const secret = 'test-token-signing-key-32-characters-long';
function token(sub, exp = Date.now() + 60000) {
  const claims = Buffer.from(JSON.stringify({ sub, exp, aud: 'louda-calls' })).toString('base64url');
  return `${claims}.${createHmac('sha256', secret).update(claims).digest('base64url')}`;
}
const wait = (socket, name) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${name}`)), 3000);
  socket.once(name, data => { clearTimeout(timer); resolve(data); });
});
const emit = (socket, name, data) => socket.timeout(2000).emitWithAck(name, data);

async function fixture(t, ringMs = 4000, notifyIncoming) {
  const logs = [], sockets = [];
  const { http, io } = createCallService({
    secret, origins: [], ringMs, connectMs: 2000, notifyIncoming,
    iceServers: () => [{ urls: 'stun:example.test' }],
    authorize: async (from, to) => {
      if (to === 'blocked') throw Error('Forbidden');
      return { fromName: from, toName: to };
    },
    saveLog: async log => { logs.push(log); },
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  function open(sub, options = {}) {
    const socket = connect(`http://127.0.0.1:${http.address().port}`, {
      reconnection: false, auth: { token: token(sub) }, ...options,
    });
    sockets.push(socket);
    return socket;
  }
  t.after(() => {
    sockets.forEach(socket => socket.close());
    return io.close();
  });
  return { open, logs };
}

test('authenticated call, busy handling, two-device answer, scoped relay, and exactly one completed log', async t => {
  const { open, logs } = await fixture(t);
  const a = open('Alice', { transports: ['websocket'] });
  const b = open('Bob', { transports: ['polling'] });
  const b2 = open('Bob');
  const c = open('Charlie');
  await Promise.all([a, b, b2, c].map(socket => wait(socket, 'connect')));
  assert.deepEqual((await emit(a, 'call:config', null)).iceServers, [{ urls: 'stun:example.test' }]);
  const incoming = wait(b, 'call:incoming');
  const call = await emit(a, 'call:start', { to: 'Bob', media: 'video' });
  assert.equal((await incoming).name, 'Alice');
  assert.match((await emit(c, 'call:start', { to: 'Bob', media: 'voice' })).error, /already/);
  const accepted = wait(a, 'call:accepted');
  const taken = wait(b2, 'call:taken');
  assert.deepEqual(await emit(b, 'call:answer', { id: call.id }), { ok: true });
  assert.equal((await accepted).id, call.id);
  assert.equal((await taken).id, call.id);
  assert.match((await emit(b2, 'call:answer', { id: call.id })).error, /ended/);

  c.emit('call:end', { id: call.id });
  c.emit('call:signal', { id: call.id, description: { type: 'offer', sdp: 'unauthorized' } });
  const offer = wait(b, 'call:signal');
  a.emit('call:signal', { id: call.id, description: { type: 'offer', sdp: 'offer' } });
  assert.equal((await offer).description.sdp, 'offer');
  const answer = wait(a, 'call:signal');
  b.emit('call:signal', { id: call.id, description: { type: 'answer', sdp: 'answer' } });
  assert.equal((await answer).description.sdp, 'answer');
  b.emit('call:connected', { id: call.id });
  a.emit('call:connected', { id: call.id });
  await delay(50);
  const ended = wait(a, 'call:ended');
  a.emit('call:end', { id: call.id });
  b.emit('call:end', { id: call.id });
  assert.equal((await ended).outcome, 'completed');
  assert.deepEqual(logs.map(({ from, to, media, outcome }) => ({ from, to, media, outcome })),
    [{ from: 'Alice', to: 'Bob', media: 'video', outcome: 'completed' }]);
});

test('denied and expired credentials, blocked targets, missed calls and declines', async t => {
  const { open, logs } = await fixture(t, 250);
  const invalid = open('bad', { auth: { token: 'bad-token' } });
  const expired = open('expired', { auth: { token: token('expired', Date.now() - 1) } });
  const missed = open('Missed');
  const a = open('Alice');
  const b = open('Bob');
  const blocked = open('Carol');
  await Promise.all([
    wait(invalid, 'connect_error'), wait(expired, 'connect_error'),
    ...[missed, a, b, blocked].map(socket => wait(socket, 'connect')),
  ]);
  assert.match((await emit(blocked, 'call:start', { to: 'blocked', media: 'voice' })).error, /unavailable/);
  const missedCall = wait(missed, 'call:ended');
  assert.equal((await emit(missed, 'call:start', { to: 'offline', media: 'voice' })).reachable, false);
  assert.equal((await missedCall).outcome, 'missed');
  const incoming = wait(b, 'call:incoming');
  const declined = wait(a, 'call:ended');
  await emit(a, 'call:start', { to: 'Bob', media: 'voice' });
  b.emit('call:end', { id: (await incoming).id });
  assert.equal((await declined).outcome, 'declined');
  assert.deepEqual(logs.map(log => log.outcome), ['missed', 'declined']);
});


test('a push invite rings an offline user, opens the exact call, and cannot start calls', async t => {
  let deliver;
  const delivered = new Promise(resolve => { deliver = resolve; });
  const { open, logs } = await fixture(t, 4000, async invite => deliver(invite));
  const caller = open('Alice');
  await wait(caller, 'connect');
  const start = await emit(caller, 'call:start', { to: 'Bob', media: 'voice' });
  assert.equal(start.reachable, true);
  const invite = await delivered;
  assert.equal(invite.to, 'Bob');
  assert.equal(invite.id, start.id);

  // Simulates opening the app from a system notification.
  const recipient = open('unused', { auth: { token: invite.token } });
  await wait(recipient, 'connect');
  assert.deepEqual((await emit(recipient, 'call:config', null)).incoming, {
    id: start.id, name: 'Alice', media: 'voice',
  });
  assert.match((await emit(recipient, 'call:start', { to: 'Charlie', media: 'voice' })).error, /Enable calling/);
  const connected = wait(caller, 'call:accepted');
  assert.deepEqual(await emit(recipient, 'call:answer', { id: start.id }), { ok: true });
  assert.equal((await connected).id, start.id);
  const replay = open('unused', { auth: { token: invite.token } });
  assert.match((await wait(replay, 'connect_error')).message, /ended/);
  const end = wait(caller, 'call:ended');
  recipient.emit('call:connected', { id: start.id });
  recipient.emit('call:end', { id: start.id });
  assert.equal((await end).outcome, 'completed');
  assert.equal(logs.length, 1);
});

test('Textmob can host authenticated calls on its existing Socket.IO namespace', async t => {
  const { createServer } = await import('node:http');
  const { Server } = await import('socket.io');
  const http = createServer();
  const io = new Server(http);
  createCallService({
    secret, namespace: io.of('/calls'),
    iceServers: () => [], authorize: async () => null, saveLog: async () => {},
  });
  const listening = once(http, 'listening');
  http.listen(0, '127.0.0.1');
  await listening;
  const url = `http://127.0.0.1:${http.address().port}/calls`;
  const caller = connect(url, { auth: { token: token('alice') }, reconnection: false });
  const invalid = connect(url, { auth: { token: 'invalid' }, reconnection: false });
  t.after(async () => {
    caller.close();
    invalid.close();
    await io.close();
  });
  const [, rejected] = await Promise.all([wait(caller, 'connect'), wait(invalid, 'connect_error')]);
  assert.match(rejected.message, /expired/);
  assert.deepEqual(await emit(caller, 'call:config', null), { iceServers: [], incoming: null });
});
