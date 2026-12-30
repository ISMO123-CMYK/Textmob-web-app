// Set SOCIAL_FLOWS=1 for groups and sharing, or VOICE_TEST=1 for the recording controls.
// Set STRESS_LISTS=1 for repeated tab switches and long lists. SNAP_VIDEO adds playback from a local MP4.
// With npm run web on port 3000, run npm run test:web after installing
// Playwright Chromium and WebKit. All remote API and chat traffic is stubbed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const pw = require('playwright');
const base = process.env.TEST_BASE || 'http://localhost:3000';
const me = { username: 'luna', fullname: 'Luna', profile_type: 'individual', verified: false, friends: ['remi'], following: ['remi'] };
const now = new Date().toISOString();
const remi = { username: 'remi', fullname: 'Remi', profile_type: 'individual', type: 'user' };
const contact = { ...remi, id: 'friend', name: 'Remi', chatId: 'c1', lastMessage: 'Meet at seven?', lastMessageTime: now, unreadCount: 1 };
const message = { id: 'msg1', text: contact.lastMessage, from: contact.id, timestamp: now, media: [] };
const post = { id: 'p1', username: 'remi', fullname: 'Remi', text: 'What song is on **repeat** today?', content_format: 'markdown', created_at: now, verified: true, likes: [], reactions: [], comments: [], media: [] };
const room = { id: 'room', host_username: 'remi', title: 'Campus life', status: 'live', members: [] };
const fixtures = {
  '/api/music/search': { results: [{ id: 'track', name: 'Test Track', artist_name: 'Test Artist', audio: '' }] },
  '/get-notifications': [{ id: 'n1', type: 'mention', sender: 'remi', username: 'luna', read: false, message: 'Remi mentioned you', link: '/post/p1', timestamp: now, created_at: now }],
  '/post-viewers': { viewers: [remi] }, '/pin-post': { ok: true }, '/account-stats': { mobcoins: 5400, rank: 3 },
  '/edit-post': { ok: true }, '/mark-notification-read': { ok: true },
  '/api/session': { username: 'luna' }, '/login': { user: me, callSession:'test' }, '/api/verify-user': { exists: true }, '/api/check-disabled': { disabled: false },
  '/profile/luna': me, '/profile/remi': remi, '/get-profiles': [remi], '/get-suggestions-feed': [remi],
  '/get-posts': [post, { ...post, id: 'p2', username: 'luna', text: 'Weekend plans?' }],
  '/get-post': { ...post, comments: [{ id: 'c', username: 'remi', text: 'Any ideas?', timestamp: now, replies: [
    { id: 'r', username: 'luna', text: 'Listen to this', timestamp: now },
  ] }] }, '/get-user-posts': [{ ...post, id: 'mine', username: 'luna', view_count: 37, likes: ['1', '2', '3', '4', '5'] }], '/create-post': { id: 'created' },
  '/snaps-feed': { snaps: [], hasMore: false }, '/get-snap/p1': { ...post, type: 'snap' },
  '/api/user/stats': { mobcoins: 5400, rank: 3 }, '/api/discussions/my-rooms': [room],
  '/api/discussions/room/room': room, '/api/discussions/active': [room], '/general/search': [remi],
  '/leaderboard': { leaderboard: [{ ...remi, totalLikes: 4, followersCount: 2 }] },
  '/api/textmob/verify': { alreadyInLouda: true, loudaUserId: 'me', textmobUser: me },
  '/api/user/me': { ...me, id: 'me', full_name: 'Luna' }, '/api/contacts': [contact],
  '/api/chats/me/friend': { id: 'c1' }, '/api/chats/single/c1': { messages: [message] },
  '/api/status': [{ user_id: 'friend', id: 's1', username: 'remi', type: 'text', content: 'Friday!', expires_at: new Date(Date.now() + 600000).toISOString() }],
};

// Keep the sweep in sync with registered routes, including aliases.
const screens = {
  '/': 'For You', '/feed': 'For You', '/auth': 'Welcome back', '/chats': 'Meet at seven?',
  '/activity': 'Notifications', '/connections': 'Friends', '/view': 'What song', '/post/:id': 'What song',
  '/menu': 'Switch Account', '/logout': 'Log out of', '/post-update': 'Edit Post', '/@(:username)': 'Gists',
  '/wallet': 'Wallet & Earnings', '/snaps': 'No Snaps Yet', '/snaps/:id': 'What song', '/snap/:id': 'What song',
  '/topsearch': 'Search', '/halloffame': 'Hall of Fame', '/tag/:hashtag': '#music', '/live/:postId': 'Coming soon',
  '/make-post/:quoteId': 'What song', '/make-post': 'Create Post', '/create-live': 'Coming soon',
  '/saved': 'No saved posts or snaps yet', '/discussions': 'Gists', '/discussions/:roomId': 'Campus life',
  '/accountscenter': 'Wallet & Earnings', '/about': 'About', '/install': 'Install Textmob',
};
const client = fs.readFileSync('../client/src/main.jsx', 'utf8');
assert.deepEqual([...client.matchAll(/\{ path: '([^']+)'/g)].map(m => m[1]).sort(), Object.keys(screens).sort());

const defaults = { ...fixtures };
async function smoke(engine) {
  Object.assign(fixtures, defaults);
  fixtures['/login'] = { callSession:'test', user: me };
  const options = engine === 'chromium' && process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  const browser = await pw[engine].launch(options);
  const iphone = engine === 'webkit';
  const page = await browser.newPage({
    ...pw.devices[iphone ? 'iPhone 13' : 'Pixel 5'], deviceScaleFactor: 1,
    colorScheme: iphone ? 'light' : 'dark', serviceWorkers: 'block',
  });
  const sent = [], errors = [], requests = [];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: data => !!data.files });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async payload => { window.__shared = payload; } });
  });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 300)); });
  await page.routeWebSocket(/socket\.io/, ws => {
    ws.send('0' + JSON.stringify({ sid: 'fake', upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 1e6 }));
    ws.onMessage(m => {
      if (m.startsWith('40')) ws.send('40{"sid":"fake"}');
      if (!m.startsWith('42')) return;
      const [event, payload] = JSON.parse(m.slice(2));
      if (event === 'send-group-message') {
        sent.push(payload);
        ws.send('42' + JSON.stringify(['new-group-message', { groupId: payload.groupId,
          message: { ...payload.message, from: 'me', id: 'gmsg' + sent.length, timestamp: now } }]));
        return;
      }
      if (event !== 'send-message') return;
      sent.push(payload);
      ws.send('42' + JSON.stringify(['new-message', { chatId: 'c1', message: { ...payload.message, from: 'me', id: 'msg2', timestamp: now } }]));
    });
  });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    if (request.method() !== 'OPTIONS') requests.push([url.pathname, request.postData()]);
    if (request.method() !== 'OPTIONS' && url.pathname === '/api/session') return route.fulfill({status: request.headers().authorization ? 200 : 401, json: {username: request.headers().authorization === 'Bearer nova-token' ? 'nova' : 'luna'},headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}});
    const data = url.pathname === '/get-post' && url.searchParams.get('id') === 'mine'
      ? { ...post, id: 'mine', username: 'luna' } : fixtures[url.pathname] || [];
    return route.fulfill({ status: data?.simulateUnavailable ? 503 : 200, json: data, headers: {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS',
    } });
  });
  const see = text => page.getByText(text).filter({visible:true}).first().waitFor({ timeout: 30000 });
  const tap = text => page.getByText(text, { exact: true }).filter({visible:true}).last().tap();
  const button = name => page.getByRole('button', { name, exact: true }).last().tap();
  async function checkViewer() {
    for (const name of ['Feed', 'Create', 'Messages', 'Menu']) {
      assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, 'Unexpected footer on ' + page.url());
    }
    await button('Open menu'); await see('Search Snaps'); await see('Messages');
    await button('Close menu');
  }
  async function visit(path, marker) {
    await page.goto(base + path, { waitUntil: 'load', timeout: 90000 });
    await see(marker);
    await page.waitForTimeout(450);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Horizontal overflow on ' + path);
    console.log(engine, path, marker);
  }
  try {
    await page.addInitScript(() => localStorage.setItem('textmob_feed_onboarded', '1'));
    if (process.env.QUICK_SEARCH) {
      await page.addInitScript(() => localStorage.setItem('textmobCallSession', JSON.stringify({token:'test'})));
      for (const [path, marker] of [['/', 'For You'], ['/snaps', 'No Snaps Yet']]) {
        await page.setViewportSize({width:320,height:720});
        await visit(path,marker);
        const search=page.getByRole('button',{name:'Search Textmob',exact:true}).last();
        const rect=await search.boundingBox();
        assert(rect && rect.width>=44 && rect.x+rect.width<=320 && rect.y<100);
        await search.tap();
        const field=page.getByPlaceholder('Search people, posts, topics…');
        await field.waitFor();
        await page.waitForFunction(()=>document.activeElement?.placeholder==='Search people, posts, topics…');
        await field.fill('remi');
        await field.press('Enter');
        await see('Remi');
      }
      console.log(engine,'PASS quick search');
      return;
    }
    if (process.env.CALL_MESSAGE_TEST) {
      await page.addInitScript(() => (localStorage.setItem('textmobCallSession',JSON.stringify({token:'test'})),localStorage.setItem('currentUser', 'luna')));
      const call = encodeURIComponent(JSON.stringify({ id: 'call-1', media: 'voice', outcome: 'completed', seconds: 71 }));
      const status = encodeURIComponent(JSON.stringify({ id: 's1', preview: 'Friday!' }));
      fixtures['/api/groups/me'] = [{ id: 'g1', name: 'Study group', members: [{ user_id: 'friend', nickname: 'Remi' }],
        messages: [{ from: 'friend', timestamp: now, text: `[louda:v1:status:${status}]\nGroup reply` }] }];
      fixtures['/api/contacts'] = [{ ...contact, lastMessage: `You: [louda:v1:status:${status}]\nMeet at seven?` }];
      fixtures['/api/chats/single/c1'] = { messages: [
        message,
        { ...message, id: 'call-log', text: `[louda:v1:call:${call}]` },
        { ...message, id: 'status-reply', text: `[louda:v1:status:${status}]\nLooks good!` },
      ] };
      await visit('/chats', 'Meet at seven?');
      await see('Remi: Group reply');
      assert.doesNotMatch(await page.locator('body').innerText(), /louda:v1/);
      await tap('Remi');
      await see('Voice call · 1:11');
      await see('Looks good!');
      assert.doesNotMatch(await page.locator('body').innerText(), /louda:v1/);
      await tap('Friday!');
      const reply = page.getByPlaceholder('Reply...');
      await reply.fill('See you Friday');
      await reply.press('Enter');
      await see('Reply sent');
      assert.match(sent.at(-1).message.text, /^\[louda:v1:status:[^\]]+\]\nSee you Friday$/);
      assert.deepEqual(errors, []);
      console.log(engine, 'PASS call log rendering, status quote and bracketed reply');
      return;
    }
    if (process.env.ACTIVITY_TEST) {
      await page.addInitScript(() => (localStorage.setItem('textmobCallSession',JSON.stringify({token:'test'})),localStorage.setItem('currentUser', 'luna')));
      fixtures['/get-notifications'] = { simulateUnavailable: true };
      await visit('/activity', 'Couldn’t load notifications');
      assert.equal(await page.getByText("You're all caught up").count(), 0);
      fixtures['/get-notifications'] = defaults['/get-notifications'];
      await tap('Try again'); await see('Remi mentioned you');
      await tap('Mentions'); await tap('Remi mentioned you'); await see('What song');
      assert(requests.some(([path]) => path === '/mark-notification-read'));
      assert(errors.length > 0);
      for (const error of errors) assert.match(error, /^Failed to load resource: .*503/);
      console.log(engine, 'PASS activity error, retry and deep link');
      return;
    }
    if (process.env.VOICE_TEST) {
      await page.addInitScript(() => {
        (localStorage.setItem('textmobCallSession',JSON.stringify({token:'test'})),localStorage.setItem('currentUser', 'luna'));
        // Linux WebKit lacks MediaRecorder. Exercise the UI and upload bridge
        // with a fake recorder there. Chromium encodes the actual test tone.
        if (!window.MediaRecorder) {
          Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: Object.assign(new EventTarget(), {
            enumerateDevices: async () => [], getUserMedia: async () => ({ getTracks: () => [] }),
          }) });
          window.AudioContext = class {
            createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
            createAnalyser() { return { frequencyBinCount: 8, disconnect() {}, getFloatTimeDomainData: a => a.fill(0.1) }; }
          };
          window.MediaRecorder = class extends EventTarget {
            static isTypeSupported() { return true; }
            start() { this.state = 'recording'; this.dispatchEvent(new Event('start')); }
            stop() {
              const data = new Blob(['voice'], { type: 'audio/mp4' });
              this.dispatchEvent(new MessageEvent('dataavailable', { data }));
              this.dispatchEvent(new Event('stop'));
            }
          };
          return;
        }
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AudioContext();
          const target = ctx.createMediaStreamDestination();
          const tone = ctx.createOscillator();
          tone.connect(target);
          tone.start();
          void ctx.resume().catch(() => {});
          return target.stream;
        };
      });
      fixtures['/api/upload'] = { url: 'https://example.org/voice.m4a', type: 'voice' };
      await visit('/chats', 'Meet at seven?');
      await tap('Remi');
      await button('Record voice message');
      await see('0:01');
      const discard = await page.getByRole('button', { name: 'Discard voice message' }).boundingBox();
      const send = await page.getByRole('button', { name: 'Send voice message' }).boundingBox();
      assert(discard.x >= 0 && send.x + send.width <= page.viewportSize().width);
      assert(discard.x + discard.width < send.x && Math.abs(discard.y - send.y) < 5);
      await button('Discard voice message');
      await page.waitForTimeout(500);
      assert.equal(sent.length, 0);
      await button('Record voice message');
      await see('0:01');
      await button('Send voice message');
      await page.waitForTimeout(1000);
      assert.equal(sent[0].message.media[0].type, 'voice');
      assert.equal(sent[0].toUserId, contact.id);
      assert.deepEqual(errors, []);
      console.log(engine, 'PASS voice record, compact layout, discard, send');
      return;
    }
    if (process.env.SOCIAL_FLOWS) {
      await page.addInitScript(() => (localStorage.setItem('textmobCallSession',JSON.stringify({token:'test'})),localStorage.setItem('currentUser', 'luna')));
      const group = { id: 'g1', name: 'Weekend crew', admin_id: 'me',
        members: [{ user_id: 'me', username: 'luna' }, { user_id: contact.id, username: 'remi', real_name: 'Remi' }] };
      fixtures['/api/groups/create'] = { group };
      fixtures['/api/groups/single/g1'] = { ...group, messages: [] };
      await visit('/chats', 'Meet at seven?');
      await tap('Groups'); await see('No conversations found');
      await button('New group');
      await page.getByPlaceholder('e.g. Family Chat').fill(group.name);
      await page.getByPlaceholder('Search contacts...').fill('Remi');
      await tap('Remi'); await button('Remove Remi');
      await tap('Remi'); await tap('Create Group (2 members)');
      await see(group.name);
      const creation = requests.find(([path]) => path === '/api/groups/create');
      assert.deepEqual(JSON.parse(creation[1]).memberIds, [contact.id]);
      const input = page.getByPlaceholder('Message', { exact: true });
      await input.fill('Hi @re'); await tap('@remi');
      await button('Send message'); await see('Hi @remi');
      assert.equal(sent.at(-1).groupId, group.id);
      assert.equal(sent.at(-1).message.text.trim(), 'Hi @remi');

      await button('Attachments');
      await see('Photos & Videos'); await see('Audio'); await see('Camera');
      assert.equal(await page.getByText('Document', { exact: true }).count(), 0);
      await button('Attachments');

      const snap = { ...post, id: 's2', type: 'post', post_type: 'snap', text: 'Weekend snap' };
      fixtures['/general/search'] = { simulateUnavailable: true };
      await visit('/topsearch', 'Search');
      const search = page.getByPlaceholder('Search people, posts, topics…');
      await search.fill('Weekend'); await search.press('Enter'); await see('Search is unavailable right now');
      fixtures['/general/search'] = [snap, { ...post, type: 'post' }];
      await tap('Try again'); await see(snap.text);
      await page.getByRole('button', { name: 'Open snap' }).waitFor();
      await see('What song');
      fixtures['/get-posts-by-ids'] = { simulateUnavailable: true };
      await page.evaluate(() => {
        localStorage.removeItem('accountListsMigrated');
        localStorage.setItem('textmob_saved_posts', '["s2","p1"]');
      });
      await visit('/saved', 'Couldn’t load saved items');
      fixtures['/get-posts-by-ids'] = [{ ...snap, type: 'snap' }, post];
      await tap('Try again'); await see(snap.text);
      assert.equal(await page.evaluate(() => localStorage.getItem('textmob_saved_posts')), null);
      await page.getByRole('button', { name: 'Open snap' }).waitFor();
      await see('What song');
      await page.getByRole('button', { name: 'Remove from saved' }).first().tap();
      await page.waitForFunction(() => localStorage.getItem('textmob_saved_posts:luna') === '["p1"]');
      if (process.env.SNAP_VIDEO) {
        fixtures['/get-posts'] = [{ ...post, media: [base + '/sample.mp4'] }];
        await page.route('**/sample.mp4', route => route.fulfill({ path: process.env.SNAP_VIDEO, contentType: 'video/mp4' }));
        await visit('/', 'What song');
        for (let i = 0; i < 3; i++) {
          await button('Open video');
          await page.waitForFunction(() => document.querySelector('video')?.paused === false);
          await button('Close video');
          await page.locator('video').waitFor({ state: 'detached' });
        }
      }
      const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
      fixtures['/get-posts'] = [{ ...post, media: [photo] }];
      await visit('/', 'What song');
      await button('Open image'); await button('Share image');
      await page.waitForFunction(() => window.__shared?.files?.[0] instanceof File);
      assert.equal(await page.evaluate(() => window.__shared.files[0].type), 'image/png');
      assert.equal(await page.evaluate(() => window.__shared.files[0].size), Buffer.from(photo.split(',')[1], 'base64').length);
      // Each deliberately failed request emits one browser resource error.
      assert.equal(errors.length, 2);
      for (const error of errors) assert.match(error, /^Failed to load resource: .*503/);
      console.log(engine, 'PASS group creation, mentions, group delivery, Search and Saved');
      return;
    }
    if (process.env.STRESS_LISTS) {
      await page.addInitScript(() => (localStorage.setItem('textmobCallSession',JSON.stringify({token:'test'})),localStorage.setItem('currentUser', 'luna')));
      await visit('/', 'For You');
      await see('What song');
      for (let i = 0; i < 3; i++) {
        await page.getByRole('button', { name: 'Snaps', exact: true }).first().tap();
        await see('No Snaps Yet');
        await button('Posts');
        await see('For You');
      }
      assert.equal(requests.filter(([path]) => path === '/snaps-feed').length, 1);

      async function scroll(row, steps, pixels) {
        const list = await row.evaluateHandle(element => {
          for (let n = element; n; n = n.parentElement) {
            if (n.scrollHeight > n.clientHeight + 100 && /scroll|auto/.test(getComputedStyle(n).overflowY)) return n;
          }
        });
        for (let i = 0; i < steps; i++) {
          await list.evaluate((el, dy) => el.scrollTop += dy || el.clientHeight, pixels);
          await page.waitForTimeout(160);
        }
        await list.dispose();
      }
      const posts = Array.from({ length: 80 }, (_, i) => ({
        ...post, id: 'post' + i, text: 'Feed item ' + i + ' — enjoy your weekend!',
      }));
      fixtures['/get-posts'] = posts;
      await visit('/', 'Feed item 0');
      await scroll(page.getByText('Feed item 0').first(), 16, 440);
      const rows = await page.getByText(/Feed item/).allInnerTexts();
      assert(rows.length < 60 && rows.some(text => /Feed item [2-7][0-9]/.test(text)));

      if (process.env.SNAP_VIDEO) {
        fixtures['/snaps-feed'] = {
          snaps: posts.map((p, i) => ({ ...p, type: 'snap', media: [base + '/sample.mp4?i=' + i] })),
          hasMore: false,
        };
        await page.route('**/sample.mp4*', route => route.fulfill({ path: process.env.SNAP_VIDEO, contentType: 'video/mp4' }));
        fixtures['/get-posts'] = [fixtures['/snaps-feed'].snaps[0]];
        await page.evaluate(() => {
          localStorage.setItem('tmob_data_saver', 'true');
          localStorage.removeItem('__feedState_luna_foryou');
        });
        await visit('/', 'Feed item 0');
        await page.getByRole('button', { name: 'Play snap' }).waitFor();
        assert.equal(await page.locator('video').count(), 0);
        await visit('/snaps', 'Feed item 0');
        await scroll(page.locator('video').first(), 6, 0);
        await page.waitForFunction(() => {
          const videos = document.querySelectorAll('video');
          return videos.length === 1 && videos[0].src.endsWith('i=6') && !videos[0].paused;
        });
      }

      fixtures['/api/chats/single/c1'] = {
        messages: Array.from({ length: 160 }, (_, i) => ({ ...message, id: 'msg' + i, status: 'read', text: 'Message ' + i })),
      };
      await visit('/chats', 'Meet at seven?');
      await tap('Remi');
      await page.waitForFunction(() => {
        const rect = document.getElementById('msg-msg159')?.getBoundingClientRect();
        return rect && rect.bottom <= innerHeight && rect.top > 0;
      });
      await page.waitForTimeout(550);
      await scroll(page.getByText('Message 159', { exact: true }).first(), 6, -300);
      const bubbles = await page.getByText(/^Message [0-9]+$/).count();
      assert(bubbles > 0 && bubbles < 160);
      assert.deepEqual(errors, []);
      console.log(engine, 'PASS mounted', rows.length, 'of 80 posts and', bubbles, 'of 160 messages');
      return;
    }
    await visit('/auth', screens['/auth']);
    await tap('Create account');
    await see('Your identity');
    await visit('/auth', 'Welcome back');
    assert.equal(await page.getByText('Forgot password?').count(), 0);
    const password = page.getByPlaceholder('Password', { exact: true });
    await password.fill('fixture');
    await button('Show password');
    assert.equal(await password.evaluate(input => input.type), 'text');
    await button('Hide password');
    assert.equal(await password.evaluate(input => input.type), 'password');
    assert.equal(await password.inputValue(), 'fixture');
    await visit('/', 'Welcome back');
    await page.getByPlaceholder('Email, username, or phone').fill('luna');
    await page.getByPlaceholder('Password', { exact: true }).fill('fixture');
    await tap('Sign in');
    await see('For You');
    await tap('Trending');
    await page.waitForTimeout(600);
    assert(requests.some(([p, body]) => p === '/get-posts' && body?.includes('trending')));
    await tap('Menu');
    await tap('Following');
    await tap('Messages');
    await see('Meet at seven?');
    await page.getByPlaceholder('Search messages or people').fill('seven');
    await tap('Remi');
    const input = page.getByPlaceholder('Message', { exact: true });
    await input.fill('See you then');
    await button('Back to messages');
    await tap('Remi');
    await input.waitFor();
    assert.equal(await input.inputValue(), 'See you then');
    await input.press('Enter');
    await see('See you then');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].message.text, 'See you then');
    await visit('/', screens['/']);
    await button('Create');
    await tap('Post');
    await page.getByPlaceholder("What's on your mind?").fill('Hello **world**');
    await tap('Next');
    await see('CATEGORIES');
    await tap('Next');
    await see('world');
    await tap('Post');
    await see('For You');
    const submissions = requests.filter(([path]) => path === '/create-post');
    assert.equal(submissions.length, 1);
    assert.match(submissions[0][1], /content_format/);
    assert.match(submissions[0][1], /markdown/);
    await see('Friday!');
    await button('My Story');
    await tap('Music');
    await page.getByPlaceholder('Search Music...').fill('Test');
    await tap('Search');
    await see('Test Track');
    await tap('Test Track');
    await see('Test Track');

    await visit('/make-post', 'Create Post');
    await page.getByPlaceholder("What's on your mind?").fill('Photo');
    await tap('Next');
    const picked = page.waitForEvent('filechooser');
    await tap('Media');
    await (await picked).setFiles({
      name: 'test.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
    });
    await page.waitForTimeout(1100);
    await tap('Next'); await tap('Post'); await see('For You');
    const uploads = requests.filter(([path]) => path === '/create-post');
    assert.equal(uploads.length, 2);
    assert.match(uploads[1][1], /filename=/);
    assert.doesNotMatch(uploads[1][1], /\[object Object\]/);

    for (const [pattern, marker] of Object.entries(screens)) {
      if (pattern === '/' || pattern === '/auth') continue;
      const path = pattern.replace('(:username)', 'remi').replace(':hashtag', 'music').replace(':roomId', 'room')
        .replace(/:(id|quoteId|postId)/, 'p1') + (pattern === '/view' ? '?id=p1' : pattern === '/post-update' ? '?id=mine' : '');
      await visit(path, marker);
      if (pattern.startsWith('/snap')) {
        await checkViewer();
        if (pattern === '/snaps/:id') {
          await button('Snap options'); await see('Not interested'); await see('Copy link');
          await tap('Save snap'); await see('Saved'); await button('Unsave'); await see('Save');
          await button('Share'); await see('WhatsApp'); await see('Telegram'); await see('Copy Link');
          await button('More…');
          await page.waitForFunction(() => window.__shared?.url === 'https://textmob.web.app/snaps/p1');
        }
      }
      if (pattern === '/accountscenter') {
        await see('Delete account on web');
        await tap('Overview');
        await see('Switch to Organisation');
      }
      if (pattern === '/chats') {
        await button('New message'); await see('Search Textmob');
      }
      if (pattern === '/activity') {
        await tap('Mentions'); await tap('Remi mentioned you'); await see('What song');
        assert(requests.some(([path]) => path === '/mark-notification-read'));
      }
      if (pattern === '/connections') {
        await see('@remi'); await button('Discover'); await see('@remi');
      }
      if (pattern === '/post/:id') {
        await tap('View 1 reply'); await see('Listen to this'); await tap('Hide replies');
      }
      if (pattern === '/post-update') {
        await page.getByPlaceholder("What's on your mind?").fill('Revised');
        await tap('Save'); await see('What song');
        assert(requests.some(([path, body]) => path === '/edit-post' && JSON.parse(body).text === 'Revised'));
      }
      if (pattern === '/wallet') {
        await tap('Show NGN'); await see('₦540'); await tap('Redeem'); await see('Organisation account required');
        await tap('Send/Earn'); await tap('Gift'); await see('Coin Gifting');
        await tap('Open Transfer Window');
        await page.getByPlaceholder('Search by name or username...').waitFor();
      }
      if (pattern === '/@(:username)') {
        await button('Profile options'); await tap('Report profile'); await see('Send report'); await tap('Cancel');
        await tap('Gists'); await see('Campus life');
        await tap('Media'); await see('None yet');
        await tap('About'); await see('Individual');
        await button('Feed'); await see('For You');
      }
      if (pattern === '/topsearch') {
        const search = page.getByPlaceholder('Search people, posts, topics…');
        await search.fill('remi'); await search.press('Enter'); await see('@remi');
      }
    }
    await visit('/?view=snaps&createSnap=1', 'Upload Video');
    await visit('/?view=snaps', 'No Snaps Yet');
    await checkViewer();
    await visit('/', 'For You');
    await button('Share post'); await see('Copy Link');
    await button('Close share');
    await visit('/snaps/p1', 'What song');
    await button('Share'); await see('Send in Messages');
    await button('Send in Messages');
    await see('FORWARD TO...');
    await tap('Remi');
    await tap('FORWARD (1)');
    await see('Message sent to 1 chat(s)!');
    assert.equal(sent.at(-1).message.text, 'Snap by @remi\nhttps://textmob.web.app/snaps/p1');
    assert.equal(sent.at(-1).toUserId, contact.id);
    if (process.env.SNAP_VIDEO) {
      fixtures['/get-snap/p1'] = { ...post, type: 'snap', media: [base + '/sample.mp4'] };
      await page.route('**/sample.mp4', route => route.fulfill({ path: process.env.SNAP_VIDEO, contentType: 'video/mp4' }));
      await visit('/snap/p1', 'What song');
      await page.locator('video').waitFor();
      await button('Mute'); await button('Unmute');
      await button('Seek');
      await button('Open menu'); await see('Search Snaps');
      await page.waitForFunction(() => document.querySelector('video')?.paused);
      await button('Close menu');
      await button('Comments'); await see('Comments');
    }
    await visit('/events', 'No upcoming events.');
    await visit('/create-event', 'Events are public');
    for (const [tab, title] of Object.entries({
      home: 'Overview', analytics: 'Analytics', snaps: 'Snaps Studio', grow: 'Milestones',
      prefs: 'Theme', push: 'Push Notifications', leaderboard: 'Hall of Fame',
    })) await visit('/accountscenter?tab=' + tab, title);
    await visit('/accountscenter?tab=prefs', 'Theme');
    await page.getByRole('switch', { name: 'Data Saver' }).tap();
    await page.getByRole('switch', { name: 'Offline Mode' }).tap();
    await visit('/accountscenter?tab=prefs', 'Recent feed posts are available offline.');
    await see('The feed uses smaller images when available.');
    await visit('/accountscenter?tab=posts', 'Pin post');
    await see('100 Mobcoins every 5 likes');
    await tap('Pin post'); await see('Unpin');
    await see('37 views · See who'); await button('37 views, see viewers'); await see('Post viewers'); await see('@remi'); await button('Close viewers');
    await visit('/accountscenter?tab=profile', 'Account type');
    await page.getByPlaceholder('Location').fill('Lagos');
    await page.getByLabel('Private account').tap();
    await tap('Save changes'); await see('Profile updated!');
    const update = requests.find(([path]) => path === '/profile/luna/update');
    assert(update && update[1].includes('Lagos') && update[1].includes('private_account'));
    await visit('/accountscenter?tab=report', 'What went wrong?');
    await visit('/accountscenter?tab=verification', 'Organisation account required');
    await page.evaluate(() => localStorage.setItem('textmobSavedAccounts', JSON.stringify([{ username: 'nova', password: 'fixture' }])));
    fixtures['/login'] = { callSession:'nova-token', user: { ...me, username: 'nova', fullname: 'Nova' } };
    fixtures['/profile/nova'] = fixtures['/login'].user;
    await visit('/menu', 'Switch Account');
    await tap('Switch Account'); await tap('Tap to switch');
    await page.waitForFunction(() => localStorage.getItem('currentUser') === 'nova');
    await see('@nova');
    await visit('/menu', '@nova');
    await tap('Log Out'); await see('Are you sure you want to log out?');
    await tap('Log Out'); await see('Welcome back');
    assert.deepEqual(errors, []);
    console.log(engine, 'PASS', Object.keys(screens).length, 'client routes');
  } catch (error) {
    console.error(page.url(), (await page.locator('body').innerText()).slice(-600), errors);
    throw error;
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const engine of process.argv.length > 2 ? process.argv.slice(2) : ['chromium', 'webkit']) await smoke(engine);
})();
