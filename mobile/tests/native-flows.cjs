// Run with node --test tests/native-flows.cjs. Use the real route, permission
// and intent handlers with OS bridges and the network replaced by test doubles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');

function load(file, mocks = {}, fetch) {
  const source = fs.readFileSync(file, 'utf8');
  const code = ts.transpileModule(source, { fileName: file, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const result = {};
  new Function('require', 'exports', 'fetch', code)(
    name => Object.hasOwn(mocks, name) ? mocks[name] : require(name), result, fetch);
  return result;
}
const links = load('src/navigation/contentLinks.ts');

test('shared content links stay in Textmob and preserve IDs', () => {
  assert.deepEqual(links.contentLink('/snap/16?ref=abc'), ['Snaps', { startSnapId: '16' }]);
  assert.deepEqual(links.contentLink('textmob://snaps/7#reply'), ['Snaps', { startSnapId: '7' }]);
  assert.deepEqual(links.contentLink('/view?id=89'), ['PostDetail', { postId: '89' }]);
  assert.deepEqual(links.contentLink('/@nova'), ['Profile', { username: 'nova' }]);
  assert.deepEqual(links.contentLink('/discussions/topic'), ['Discussions', { roomId: 'topic' }]);
  assert.equal(links.contentLink('https://textmob.web.app.example.org/post/9'), null);
  assert.equal(links.contentLink('/snap/%ZZ'), null);
});

for (const os of ['ios', 'android']) {
  test(os + ' push registration, opt-out, cold and warm notifications', async () => {
    const values = new Map();
    const sent = [], routes = [], chats = [], channels = [], categories = [], callActions = [], replyOptions = [];
    let listener, handler, resume, clears = 0, dismissed = 0, online = true, granted = true;
    const settle = () => new Promise(setImmediate);
    const response = (identifier, data) => ({ notification: { date: 10, request: { identifier, content: { data: { recipientUsername: "luna", ...data } } } } });
    const cold = response('cold', { link: 'https://textmob.web.app/snaps/s1', postId: 's1', notifType: 'comment' });
    const push = load('src/louda/push.ts', {
      'react-native': { Platform: { OS: os }, AppState: { addEventListener(_, fn) { resume = fn; } } },
      'expo-notifications': {
        setNotificationHandler(h) { handler = h; },
        async dismissAllNotificationsAsync() { dismissed++; }, async setBadgeCountAsync() {},
        AndroidImportance: { HIGH: 4 }, async deleteNotificationChannelAsync() {},
        async setNotificationChannelAsync(name) { channels.push(name); },
        async setNotificationCategoryAsync(id, actions) { categories.push([id, actions]); },
        async getPermissionsAsync() { return { granted }; },
        async getExpoPushTokenAsync() { return { data: 'fixture' }; },
        addNotificationResponseReceivedListener(fn) { listener = fn; },
        getLastNotificationResponse() { return cold; }, clearLastNotificationResponse() { clears++; },
      },
      '../api/client': { API_BASE_URL: 'https://fixture.invalid', sessionToken: async () => 'test-session' },
      '../navigation/contentLinks': links,
      '../utils/storage': { storage: { getStore: key => values.get(key) ?? null, setStore: (k,v) => values.set(k,v),
        removeStore: k => values.delete(k), getSecure: k => values.get(k) ?? null,
        setSecure: (k,v) => values.set(k,v), removeSecure: k => values.delete(k) } },
      '../navigation/navigationRef': { navigationRef: { isReady: () => true, getRootState: () => ({ routeNames: ['MainTabs'] }),
        navigate: (...args) => routes.push(args) } },
      './session': { getTextmobUser: async () => 'luna', getTextmobUserSync: () => 'luna',
        openChatWith: (user, opts) => { chats.push(user); replyOptions.push(opts); }, openGroupChatWith: group => chats.push(group) },
    }, async (_, opts) => { sent.push(JSON.parse(opts.body)); return { ok: online }; });
    push.setPushAccount('luna');
    push.initPushNotifications();
    listener(cold);
    await settle();
    assert.equal(routes.length, 1);
    assert.equal(clears, 1);
    assert.equal(routes[0][0], 'Snaps');
    assert.equal(routes[0][1].startSnapId, 's1');
    assert.ok(routes[0][1].comments);
    listener(response('reply', { postId: '42', notifType: 'reply', replyable: true, commentId: 'c1' }));
    await settle();
    assert.equal(routes[1][1].replyToCommentId, 'c1');
    listener(response('group', { type: 'louda', isGroup: true, peerId: 'room' }));
    listener(response('contact', { type: 'louda', isGroup: 'false', peerId: 'other', peerUsername: 'remi' }));
    await settle();
    assert.deepEqual(chats, ['room', 'remi']);

    assert.deepEqual(categories[0][1].map(action => action.identifier), ['louda-answer', 'louda-decline']);
    const invite = { type: 'louda-call', callId: 'c-1', token: 'test-signed-invite', expiresAt: 123 };
    listener({ ...response('answer', invite), actionIdentifier: 'louda-answer' });
    await settle();
    const unsubscribe = push.subscribeToIncomingCallActions(action => callActions.push(action));
    assert.equal(callActions[0].action, 'answer');
    listener({ ...response('decline', invite), actionIdentifier: 'louda-decline' });
    listener({ ...response('other-account', { ...invite, recipientUsername: 'nova' }), actionIdentifier: 'louda-answer' });
    listener({ ...response('new-post', { postId: 'fresh-post' }), actionIdentifier: 'textmob-reply' });
    listener({ ...response('message-reply', { type: 'louda', peerUsername: 'remi', messageRef: 'server-message-ref' }), actionIdentifier: 'textmob-reply' });
    await settle();
    assert.deepEqual(callActions.map(action => action.action), ['answer', 'decline']);
    assert.equal(routes[4][1].postId, 'fresh-post');
    assert.ok(routes[4][1].focusReply);
    assert.equal(replyOptions.at(-1).messageRef, 'server-message-ref');
    routes.splice(4);
    unsubscribe();

    assert.equal(sent.length, 0);
    assert.equal(await push.setPushEnabled(true), true);
    assert.equal(sent[0].username, 'luna');
    assert.equal(sent[0].platform, os);
    assert.deepEqual(channels, os === 'android' ? ['louda-calls', 'messages'] : []);
    await push.setPushEnabled(false);
    assert.equal(sent[1].enabled, false);
    assert.equal(dismissed, 1);
    assert.equal(await push.registerForPushNotificationsAsync(), false);
    assert.equal((await handler.handleNotification(cold.notification)).shouldShowBanner, false);
    push.setPushAccount('nova');
    assert.equal(await push.registerForPushNotificationsAsync(), true);
    listener(response('wrong', { postId: '33' }));
    listener(response('unknown', { recipientUsername: undefined, postId: '34' }));
    await settle();
    assert.equal(routes.length, 4);
    assert.equal((await handler.handleNotification(cold.notification)).shouldShowBanner, false);
    const nova = response('nova', { recipientUsername: 'nova', postId: '35' });
    assert.equal((await handler.handleNotification(nova.notification)).shouldShowBanner, true);
    listener(nova);
    online = false;
    push.setPushAccount('');
    await push.unregisterTokenFor('nova');
    await settle();
    assert.equal(routes.length, 4);
    assert.ok(values.has('textmobPushRemoval'));
    online = true;
    resume('active');
    await settle();
    assert.equal(sent.at(-1).username, 'nova');
    assert.equal(sent.at(-1).enabled, false);
    assert.equal(values.has('textmobPushRemoval'), false);
    push.setPushAccount('luna');
    assert.equal(await push.registerForPushNotificationsAsync(), false);
    const registering = push.setPushEnabled(true);
    push.setPushAccount('nova');
    assert.equal(await registering, false);
    assert.equal(sent.at(-1).enabled, false);
    assert.equal(await push.registerForPushNotificationsAsync(), true);
    granted = false;
    resume('active');
    await settle();
    assert.equal(sent.at(-1).enabled, false);
    granted = true;
    resume('active');
    await settle();
    assert.equal(sent.at(-1).username, 'nova');
    assert.equal(push.pushSoundEnabled(), true);
  });

  test(os + ' incoming share destinations and limits', () => {
    const routes = [], payloads = [];
    const native = { Modal: 'Modal', Platform: { OS: os }, StyleSheet: { create: v => v } };
    const screen = load('src/screens/share/ShareToTextmobScreen.tsx', {
      'react-native': native, react: { useState: v => [v], useEffect() {}, useMemo: fn => fn() },
      '../../components/Text': { Text: 'Text' }, '../../components/Ripple': { Ripple: 'Ripple' },
      'react-native-safe-area-context': {}, '@expo/vector-icons/build/Ionicons': {}, 'expo-file-system': {},
      '../../context/ThemeContext': { useTheme: () => ({ colors: {} }) },
      '../../context/AuthContext': { useAuth: () => ({ user: { username: 'luna' } }) },
      '@react-navigation/native': { StackActions: { push: (name, params) => [name, params] } },
      '../../navigation/navigationRef': { navigationRef: { dispatch: action => routes.push(action), navigate: name => routes.push([name]) } },
      '../../louda/pendingShare': { setPendingChatShare: p => payloads.push(p) },
      '../../utils/media': load('src/utils/media.ts', { 'react-native': native }),
    }).default;
    function buttons(intent) {
      const rows = [];
      function visit(element) {
        if (!React.isValidElement(element)) return;
        if (element.type === 'Ripple') rows.push(element.props);
        React.Children.forEach(element.props.children, visit);
      }
      const overlay = screen({ intent, onDone() {} });
      assert.equal(overlay.type, 'Modal');
      assert.equal(overlay.props.visible, true);
      visit(overlay);
      return rows.slice(1);
    }
    const path = os === 'ios' ? '/cache/file.mp4' : 'content://media/file.mp4';
    const video = { path, mimeType: 'video/mp4', fileName: 'file.mp4', size: 100 };
    const [chat, post, snap] = buttons({ files: [video], text: 'Weekend' });
    chat.onPress(); post.onPress(); snap.onPress();
    assert.deepEqual(routes.map(r => r[0]), ['Chats', 'CreatePost', 'Snaps']);
    assert.equal(payloads[0].files[0].uri, os === 'ios' ? 'file://' + path : path);
    assert.equal(routes[2][1].sharedCaption, 'Weekend');
    assert.equal(routes[2][1].sharedVideo.size, 100);
    const mixed = buttons({ files: [video, { path: 'file:///audio.m4a', mimeType: 'audio/mp4' }] });
    assert.equal(mixed[2].disabled, true);
    mixed[1].onPress();
    assert.equal(routes.at(-1)[1].sharedMedia.length, 1);
    const large = buttons({ files: [{ ...video, size: 110 * 1024 * 1024 }] });
    assert(large[0].disabled && large[2].disabled);
    buttons({ text: 'https://example.org', webUrl: 'https://example.org' })[0].onPress();
    assert.equal(payloads.at(-1).text, 'https://example.org');
    const pdf = { path: '/cache/notes.pdf', mimeType: 'application/pdf', fileName: 'notes.pdf' };
    assert.equal(buttons({ files: [pdf] }).length, 0);
    buttons({ files: [pdf, video] })[0].onPress();
    assert.deepEqual(payloads.at(-1).files.map(file => file.name), ['file.mp4']);
  });
}

for (const os of ['android', 'ios']) {
  test(os + ' shares image bytes using a local file and rejects error pages', async () => {
    const shared = [];
    const files = new Map();
    const image = Buffer.from([137, 80, 78, 71]);
    const { shareImage } = load('src/utils/shareImage.ts', {
      'react-native': { Platform: { OS: os }, Share: { share: ({ url }) => shared.push(url) } },
      'expo-modules-core': { requireOptionalNativeModule: () => ({}) },
      'expo-sharing': { shareAsync: (url, options) => {
        assert.equal(options.mimeType, 'image/png');
        shared.push(url);
      } },
      'expo-file-system/legacy': {
        cacheDirectory: 'file:///cache/',
        async downloadAsync(url, path) {
          files.set(path, image);
          return { status: 200, mimeType: url.endsWith('bad') ? 'text/html' : 'image/png' };
        },
        async moveAsync({ from, to }) { files.set(to, files.get(from)); files.delete(from); },
        async deleteAsync(path) { files.delete(path); },
      },
    });
    await shareImage('https://example.org/image?id=42');
    assert.match(shared[0], /^file:\/\/\/cache\/textmob-\d+\.png$/);
    assert.deepEqual(files.get(shared[0]), image);
    await assert.rejects(() => shareImage('https://example.org/bad'));
    assert.equal(shared.length, 1);
  });
}

test('a quick release during camera startup waits for video mode and frames', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5000 });
  const hooks = [];
  let index = 0;
  const effects = [];
  const camera = {
    starts: 0, stops: 0,
    recordAsync() { this.starts++; return new Promise(resolve => { this.finish = resolve; }); },
    stopRecording() { this.stops++; this.finish({ uri: 'file:///clip.mp4' }); },
  };
  const captures = [];
  const { InAppCamera } = load('src/louda/components/InAppCamera.tsx', {
    react: {
      useState(value) {
        const i = index++;
        if (!(i in hooks)) hooks[i] = value;
        return [hooks[i], next => { hooks[i] = next; }];
      },
      useRef(value) { return hooks[index++] ??= { current: value }; },
      useCallback: fn => fn,
      useEffect(fn, deps) {
        // Run the effect that starts a queued capture after the preview mounts.
        if (deps.includes('picture') || deps.includes('video')) effects.push(fn);
      },
    },
    'react-native': { StyleSheet: { create: v => v }, View: 'View' },
    'expo-camera': {
      CameraView: 'Camera', useCameraPermissions: () => [{ granted: true }],
      useMicrophonePermissions: () => [{ granted: true }],
    },
    '../../components/Text': { Text: 'Text' }, '../../components/Ripple': { Ripple: 'Ripple' },
    '../icons': { Icons: { x: 'x', refresh: 'refresh' } },
  });
  function render() {
    index = 0;
    let preview, shutter;
    function visit(node) {
      if (!React.isValidElement(node)) return;
      if (node.type === 'Camera') preview = node.props;
      if (node.props.onPressIn) shutter = node.props;
      React.Children.forEach(node.props.children, visit);
    }
    visit(InAppCamera({ onCapture: value => captures.push(value), onCancel() {} }));
    preview.ref.current = camera;
    effects.splice(0).forEach(fn => fn());
    return { preview, shutter };
  }
  const first = render();
  assert.equal(first.preview.mode, 'picture');
  first.preview.onCameraReady();
  render().shutter.onPressIn();
  t.mock.timers.tick(310);
  const waiting = render();
  assert.equal(waiting.preview.mode, 'video');
  waiting.shutter.onPressOut();
  assert.equal(camera.starts, 0);
  waiting.preview.onCameraReady();
  render();
  assert.equal(camera.starts, 1);
  t.mock.timers.tick(500);
  assert.equal(camera.stops, 0);
  t.mock.timers.tick(600);
  await Promise.resolve();
  assert.equal(camera.stops, 1);
  assert.equal(captures[0].type, 'video');
});

test('Louda rejects documents before building an upload', async () => {
  const media = load('src/utils/media.ts', { 'react-native': { Platform: { OS: 'android' } } });
  for (const mime of ['image/png', 'audio/mp4', 'video/mp4']) assert(media.isChatMedia(mime));
  let attempted = false;
  const { uploadFile } = load('src/louda/api.ts', {
    '../utils/media': { ...media, appendMedia: () => { attempted = true; } },
    './profileLookup': load('src/louda/profileLookup.ts'), './constants': {}, '../api/client': {}, '../utils/multipart': {},
  });
  for (const type of ['application/pdf', 'text/csv', 'text/plain', 'application/octet-stream', undefined]) {
    await assert.rejects(uploadFile({ uri: 'file:///cache/notes', type }), /Only photos/);
  }
  assert.equal(attempted, false);
});

test('queued pushes reject moved tokens, disabled and missing accounts, and fail closed on lookup failure', async () => {
  const { currentRecipients } = require('../../server/pushOwnership');
  const result = { data: [
    { username: 'nova', userType: '[{"token":"shared"}]' },
    { username: 'blocked', disabled: 'true', userType: '[{"token":"other"}]' },
    { username: 'luna', userType: '[]' },
  ] };
  const db = { from: () => ({ select: () => ({ in: async () => result }) }) };
  const rows = ['nova', 'luna', 'blocked', 'missing'].map(username =>
    ({ username, token: username === 'blocked' ? 'other' : 'shared' }));
  assert.deepEqual(await currentRecipients(db, rows, JSON.parse), [rows[0]]);
  assert.ok(rows.slice(1).every(row => row.status === 'dead_token'));
  result.error = new Error('offline');
  await assert.rejects(currentRecipients(db, rows, JSON.parse), /offline/);
});

test('request cache coalesces reads, evicts old entries and keeps badges fresh', async () => {
  let count = 0;
  const api = load('src/api/client.ts', { '../utils/storage': {} }, async () => {
    const id = ++count;
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ id }) };
  });
  const reads = await Promise.all([api.apiGet('/0'), api.apiGet('/0')]);
  assert.equal(count, 1);
  assert.deepEqual(reads[0], reads[1]);
  for (let i = 1; i <= 48; i++) await api.apiGet('/' + i);
  assert.equal((await api.apiGet('/48')).data.id, 49);
  assert.equal((await api.apiGet('/0')).data.id, 50);
  for (const id of [51, 52]) {
    assert.equal((await api.apiFetch('/badge', { cache: 'no-store' })).data.id, id);
  }
  api.clearApiCache();
  assert.equal((await api.apiGet('/0')).data.id, 53);
});

test('background and logout stop analytics, switching resets scroll history', async () => {
  const events = [];
  let change;
  const analytics = load('src/utils/analytics.ts', {
    '../api/client': { apiPost: async (_, payload) => events.push(payload) },
    'react-native': {
      Platform: { OS: 'ios' }, Dimensions: { get: () => ({}) },
      AppState: { currentState: 'background', addEventListener(_, listener) {
        change = listener;
        return { remove() { change = null; } };
      } },
    },
  });
  try {
    for (const name of ['luna', 'nova']) {
      analytics.initTracking(name);
      change('active');
      change('active');
      analytics.trackScrollDepth(25);
      change('background');
      analytics.stopTracking();
      analytics.trackPageView('signed-out');
      assert.equal(change, null);
    }
    assert.deepEqual(events.filter(e => e.event === 'app_open').map(e => e.username), ['luna', 'nova']);
    assert.deepEqual(events.filter(e => e.event === 'scroll_depth').map(e => e.username), ['luna', 'nova']);
    assert.equal(events.some(e => e.event === 'page_view'), false);
  } finally {
    analytics.stopTracking();
  }
});

test('Activity and its badge use the newest notifications, reminders are grouped per device', () => {
  const { recentNotifications, reminders } = require('../../server/pushOwnership');
  const notifications = Array.from({ length: 180 }, (_, id) => ({ id, read: id < 178, data: { postId: id } }));
  assert.deepEqual(recentNotifications(notifications, 150, true), { unreadCount: 2 });
  assert.equal(recentNotifications(notifications, 150, false)[0].id, 179);
  const user = { username: 'luna', notifications };
  const digest = reminders(user, ['a', 'a', null, 'b']);
  assert.equal(digest.length, 2);
  assert.deepEqual(digest[0].message.data, { recipientUsername: 'luna' });
  assert.match(digest[0].message.body, /2 unread/);
  notifications[178].read = true;
  assert.equal(reminders(user, ['a'])[0].message.data.postId, 179);
  assert.deepEqual(reminders({ ...user, disabled: 'true' }, ['a']), []);
});

function loginFixture(fetch) {
  const client = load('src/api/client.ts', { '../utils/storage': {} }, fetch);
  return load('src/api/auth.ts', { './client': client }).loginAPI;
}

test('sign-in survives a slow start and preserves password whitespace', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const login = loginFixture(async (url, { signal, body }) => {
    assert.equal(url, 'https://asilfcismail.onrender.com/login');
    assert.deepEqual(JSON.parse(body), { identifier: 'fixture', password: ' test ' });
    t.mock.timers.tick(60000);
    assert.equal(signal.aborted, false);
    return Response.json({ user: { username: 'fixture' } });
  });
  assert.equal((await login(' fixture ', ' test ')).ok, true);
});

test('Expo cancellation on timeout is readable and never resubmits credentials', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const login = loginFixture(async (_, { signal }) => {
    calls++;
    t.mock.timers.tick(75000);
    assert.equal(signal.aborted, true);
    throw new TypeError('fetch failed: Fetch request has been canceled');
  });
  assert.match((await login('fixture', 'test')).error, /too long/);
  assert.equal(calls, 1);
});

test('sign-in distinguishes interrupted requests, bad credentials and throttling', async () => {
  const canceled = loginFixture(async () => { throw new TypeError('fetch failed: Fetch request has been canceled'); });
  assert.match((await canceled('fixture', 'test')).error, /connection/);
  for (const [status, message] of [[400, /Invalid identifier/], [403, /disabled/], [429, /wait/], [503, /temporarily unavailable/]]) {
    const login = loginFixture(async () => Response.json({ error: status === 403 ? 'disabled' : 'Invalid identifier' }, { status }));
    assert.match((await login('fixture', 'test')).error, message);
  }
});

function loudaSignupFixture({ verify, profile, connect }) {
  const stored = new Map();
  const api = load('src/louda/api.ts', {
    './profileLookup': load('src/louda/profileLookup.ts'),
    './constants': { LOUDA_API_URL: 'https://example.invalid' },
    '../utils/media': {}, '../utils/multipart': {},
    '../api/client': { apiFetch: profile },
  }, (url, req) => url.includes('/verify?') ? verify() : connect(JSON.parse(req.body)));
  const session = load('src/louda/session.ts', {
    './api': api, './pendingShare': { setPendingChatShare() {} }, './socket': { disconnectLoudaSocket() {} },
    './utils': load('src/louda/utils.ts', { '../components/Alerts': {}, './constants': {} }),
    '../utils/storage': {
      getSecure: async () => 'fresh', setStore: async (key, value) => stored.set(key, value),
      removeStore: async key => stored.delete(key), getStore: async key => stored.get(key),
    },
  });
  return { session, stored };
}
const missingMirror = () => Response.json({ error: 'Textmob user not found' }, { status: 404 });
const freshProfile = { username: 'fresh', fullname: 'Fresh User', phone: '08012345678' };

test('new TextDB users connect once despite missing mirror and concurrent startup', async () => {
  let calls = 0;
  const { session, stored } = loudaSignupFixture({
    verify: missingMirror,
    profile: async path => { assert.equal(path, '/profile/fresh'); return { ok: true, data: freshProfile }; },
    connect: body => {
      calls++;
      assert.equal(body.userId, 'fresh');
      assert.equal(body.phone, '+2348012345678');
      assert.equal(body.full_name, 'Fresh User');
      return Response.json({ userId: 'linked' }, { status: 201 });
    },
  });
  const [a, b] = await Promise.all([session.ensureLoudaSession(), session.ensureLoudaSession()]);
  assert.equal(calls, 1);
  assert.equal(a.loudaUserId, b.loudaUserId);
  assert.equal(stored.get('loudaUserId'), 'linked');
});

test('existing users skip provisioning, failed verification allows retry', async () => {
  let count = 0;
  const { session } = loudaSignupFixture({
    verify: () => ++count === 1 ? Response.json({ error: 'offline' }, { status: 503 }) :
      Response.json({ textmobUser: freshProfile, alreadyInLouda: true, loudaUserId: 'old' }),
  });
  await assert.rejects(session.ensureLoudaSession(), /offline/);
  assert.equal((await session.ensureLoudaSession()).loudaUserId, 'old');
});

test('missing phones, account conflicts, wrong profiles and late logins cannot bind a session', async () => {
  for (const [data, message] of [
    [{ ...freshProfile, phone: null }, /phone number/],
    [{ ...freshProfile, username: 'other' }, /confirm/],
    [freshProfile, /Identity Conflict/],
  ]) {
    const { session, stored } = loudaSignupFixture({
      verify: missingMirror, profile: async () => ({ ok: true, data }),
      connect: () => Response.json({ error: 'Identity Conflict' }, { status: 409 }),
    });
    await assert.rejects(session.ensureLoudaSession(), message);
    assert.equal(stored.size, 0);
  }
  const { session, stored } = loudaSignupFixture({
    verify: missingMirror, profile: async () => ({ ok: true, data: freshProfile }),
    connect: async () => { await session.clearLoudaSession(); return Response.json({ userId: 'stale' }); },
  });
  await assert.rejects(session.ensureLoudaSession(), /account changed/);
  assert.equal(stored.size, 0);
});
