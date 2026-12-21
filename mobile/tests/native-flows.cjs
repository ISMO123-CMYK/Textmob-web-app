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
    const values = new Map([['textmobPushOptIn', 'false']]);
    const sent = [], routes = [], chats = [], channels = [];
    let listener, clears = 0;
    const response = (identifier, data) => ({ notification: { date: 10, request: { identifier, content: { data } } } });
    const cold = response('cold', { link: 'https://textmob.web.app/snaps/s1', postId: 's1', notifType: 'comment' });
    const push = load('src/louda/push.ts', {
      'react-native': { Platform: { OS: os } },
      'expo-notifications': {
        setNotificationHandler() {}, AndroidImportance: { HIGH: 4 }, async deleteNotificationChannelAsync() {},
        async setNotificationChannelAsync(name) { channels.push(name); },
        async getPermissionsAsync() { return { granted: true }; },
        async getExpoPushTokenAsync() { return { data: 'fixture' }; },
        addNotificationResponseReceivedListener(fn) { listener = fn; },
        getLastNotificationResponse() { return cold; }, clearLastNotificationResponse() { clears++; },
      },
      '../api/client': { API_BASE_URL: 'https://fixture.invalid' },
      '../navigation/contentLinks': links,
      '../utils/storage': { storage: { getStore: key => values.get(key) ?? null, setStore: (k,v) => values.set(k,v) } },
      '../navigation/navigationRef': { navigationRef: { isReady: () => true, getRootState: () => ({ routeNames: ['MainTabs'] }),
        navigate: (...args) => routes.push(args) } },
      './session': { getTextmobUser: async () => 'luna', getTextmobUserSync: () => 'luna',
        openChatWith: user => chats.push(user), openGroupChatWith: group => chats.push(group) },
    }, async (_, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true }; });
    push.initPushNotifications();
    listener(cold);
    assert.equal(routes.length, 1);
    assert.equal(clears, 1);
    assert.equal(routes[0][0], 'Snaps');
    assert.equal(routes[0][1].startSnapId, 's1');
    assert.ok(routes[0][1].comments);
    listener(response('reply', { postId: '42', notifType: 'reply', replyable: true, commentId: 'c1' }));
    assert.equal(routes[1][1].replyToCommentId, 'c1');
    listener(response('group', { type: 'louda', isGroup: true, peerId: 'room' }));
    listener(response('contact', { type: 'louda', isGroup: 'false', peerId: 'other', peerUsername: 'remi' }));
    assert.deepEqual(chats, ['room', 'remi']);
    assert.equal(await push.registerForPushNotificationsAsync(), false);
    assert.equal(sent.length, 0);
    assert.equal(await push.setPushEnabled(true), true);
    assert.equal(sent[0].username, 'luna');
    assert.equal(sent[0].platform, os);
    assert.deepEqual(channels, os === 'android' ? ['messages'] : []);
    await push.setPushEnabled(false);
    assert.equal(sent[1].enabled, false);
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
    './constants': {}, '../api/client': {}, '../utils/multipart': {},
  });
  for (const type of ['application/pdf', 'text/csv', 'text/plain', 'application/octet-stream', undefined]) {
    await assert.rejects(uploadFile({ uri: 'file:///cache/notes', type }), /Only photos/);
  }
  assert.equal(attempted, false);
});
