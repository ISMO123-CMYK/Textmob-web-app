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
    const native = { Platform: { OS: os }, StyleSheet: { create: v => v } };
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
      visit(screen({ intent, onDone() {} }));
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
  });
}
