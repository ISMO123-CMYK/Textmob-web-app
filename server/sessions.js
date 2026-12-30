const { randomBytes, createHash } = require('node:crypto');
const { verifyToken } = require('../textdb/admin');
const origins = new Set(['https://textmob.web.app','https://textmob.firebaseapp.com','https://asilfcismail.onrender.com',
  ...(process.env.WEB_ORIGINS || '').split(',').filter(Boolean)]);
function trusted(origin) {
  return origins.has(origin) || (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin));
}
const cookieToken = headers => /(?:^|; *)__Host-textmob=([\w-]{43})(?:;|$)/.exec(headers.cookie || '')?.[1];
function cookie(res,token,remember=true) {
  res.append('Set-Cookie','__Host-textmob='+token+'; Path=/; Secure; HttpOnly; SameSite=None; Partitioned'+
    (!token ? '; Max-Age=0' : remember ? '; Max-Age=2592000' : ''));
}
const DAY = 86400000;
const digest = token => createHash('sha256').update(token).digest('hex');
const publicWrites = new Set(['/login','/signup','/forgot-password','/verify-reset-code','/reset-password',
  '/api/account-deletion','/api/age/start','/api/age/check','/api/louda/call-notify','/webhooks/devpay','/api/early-testers',
  '/get-posts','/get-posts-by-ids','/snaps-feed','/tatu','/api/push-opened']);
const privateReads = new Set(['/api/session','/post-viewers','/get-notifications','/blocked-users','/ms-unread',
  '/get-messages','/search-messages','/account-stats','/t/wallet','/api/louda-unread','/api/discussions-unread',
  '/api/discussions/my-rooms','/api/discussions/my-archive','/api/user/payouts','/api/user/stats','/api/user/boosted-posts',
  '/api/devpay/verification-status','/api/textmob-plus/status']);
const adminPaths = new Set(['/api/asilfcismail/data','/api/migrate-friends','/trigger-notifications','/sitemap-refresh','/_db-stats','/_memory']);
const pathOf = req => req.path.toLowerCase().replace(/\/+$/, '') || '/';
async function checked(query) {
  const {data,error} = await query;
  if (error) throw error;
  return data;
}
function actor(req,res,next) {
  const path = pathOf(req);
  const fields = ['currentUsername','host_username','viewerUsername','fromId','sender'];
  if (!['/follow','/friend','/api/early-testers'].includes(path) && !path.endsWith('/change-username')) fields.push('username');
  if (['/t/wallet','/api/user/payouts','/api/redeem'].includes(path)) fields.push('userId');
  if (path === '/follow-status') fields.push('from');
  if (path === '/get-messages') fields.push('user1');
  if (path === '/search-messages') fields.push('user');
  for (const input of [req.body,req.query]) {
    if (fields.some(k => input?.[k] != null && input[k] !== req.authUser))
      return res.status(403).json({error:'Account mismatch'});
  }
  next();
}
module.exports = function sessions(db) {
  const attempts = new Map();
  let sockets;
  function disconnect(room) { sockets?.in?.(room).disconnectSockets(true); }
  function limited(key, max) {
    const now = Date.now();
    if (attempts.size > 5000) for (const [k,v] of attempts) if (v.end < now) attempts.delete(k);
    let item = attempts.get(key);
    if (!item || item.end < now) attempts.set(key,item={count:0,end:now+60000});
    return ++item.count > max;
  }
  async function issue(user, expires=Date.now()+30*DAY) {
    if (user.id == null || !user.username) throw new Error('Missing account identity');
    const token = randomBytes(32).toString('base64url');
    await checked(db.from('login_sessions').insert({id:digest(token),account:String(user.id),
      expires:new Date(expires).toISOString()}));
    return token;
  }
  async function lookup(token) {
    if (!/^[\w-]{43}$/.test(token || '')) return null;
    const row = await checked(db.from('login_sessions').select('*').eq('id',digest(token)).maybeSingle());
    if (!row || !(Date.parse(row.expires)>Date.now())) return null;
    const user = await checked(db.from('users').select('id,username,disabled').eq('id',row.account).maybeSingle());
    return user && String(user.disabled) !== 'true' ? {...user,expires:Date.parse(row.expires)} : null;
  }
  // Marker IDs contain a colon, so they can never match a SHA-256 session ID.
  // Keep them through the last possible expiry of a previous login.
  async function revoke(id) {
    await checked(db.from('login_sessions').upsert({id:'blocked:'+digest(String(id)),
      account:'',expires:new Date(Date.now()+30*DAY).toISOString()}));
    await checked(db.from('login_sessions').delete().eq('account',String(id)));
    disconnect('account:'+id);
  }
  async function upgrade(req,res,token) {
    res.set('Cache-Control','no-store');
    const reject=()=>res.status(401).json({error:'Sign in again'});
    if (limited('upgrade:'+req.ip,60)) return res.sendStatus(429);
    if ((process.env.LOUDA_CALL_SECRET || '').length<32 || !token) return reject();
    const username=require('./loudaCalls').readLoginSession(req.get('authorization'));
    if (!username || username!==req.body?.username) return reject();
    const {exp}=JSON.parse(Buffer.from(token.split('.')[0],'base64url').toString());
    if (!Number.isSafeInteger(exp) || exp>Date.now()+30*DAY) return reject();
    const user=await checked(db.from('users').select('id,username,disabled,created_at')
      .eq('username',username).maybeSingle());
    if (!user || user.username!==username || String(user.disabled)==='true' ||
        Date.parse(user.created_at)>exp-30*DAY) return reject();
    const blocked=await checked(db.from('login_sessions').select('id')
      .eq('id','blocked:'+digest(String(user.id))).maybeSingle());
    if (blocked) return reject();
    // Unique insert makes this exchange single-use across restarts and workers.
    const marker='used:'+digest(token);
    const {error}=await db.from('login_sessions').insert({id:marker,account:'',expires:new Date(exp).toISOString()});
    if (error) {
      if (error.code==='23505' || /unique constraint/i.test(error.message)) return reject();
      throw error;
    }
    const fresh=await issue(user,exp);
    if (req.get('X-Textmob-Web')==='1') {
      cookie(res,fresh);
      return res.json({username});
    }
    return res.json({username,callSession:fresh});
  }
  async function guard(req,res,next) {
    try {
      const path = pathOf(req);
      let token = /^Bearer (\S+)$/.exec(req.get('authorization') || '')?.[1];
      const admin = /(?:^|; *)__Host-dashboard=([0-9a-f.]+)/.exec(req.headers.cookie || '')?.[1];
      if (path==='/asilfcismail' || path==='/api/admin/logout') {
        res.set({'Cache-Control':'no-store','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'});
        if (path==='/asilfcismail') {
          if (!verifyToken(admin)) return res.sendFile(require('path').join(__dirname,'admin-login.html'));
          return next();
        }
        res.clearCookie('__Host-dashboard',{secure:true,httpOnly:true,sameSite:'strict',path:'/'});
        return res.sendStatus(204);
      }
      if (/^\/api\/admin(?:\/|$)/.test(path) || adminPaths.has(path) || (path==='/tatu' && req.method!=='POST')) {
        res.set('Cache-Control','no-store');
        if (!token && verifyToken(admin) && (!req.get('origin') || req.get('origin')==='https://'+req.get('host') || req.get('sec-fetch-site')==='same-origin')) {
          token=admin;
          req.headers.authorization='Bearer '+admin;
        }
        if (!verifyToken(token)) return res.status(401).json({error:'Admin sign-in required'});
        return next();
      }
      if (path.startsWith('/blackbaze-admin/') || path==='/blackbaze-admin' || path.startsWith('/api/calls/internal/')) return next();
      if (req.get('origin') && !trusted(req.get('origin')) && (cookieToken(req.headers) || path==='/login' && req.get('X-Textmob-Web')))
        return res.sendStatus(403);
      if (path==='/api/session/upgrade' && req.method==='POST') {
        if (req.get('origin') && !trusted(req.get('origin'))) return res.sendStatus(403);
        return await upgrade(req,res,token);
      }
      if (!token && cookieToken(req.headers)) {
        if (!trusted(req.get('origin')) && req.get('sec-fetch-site')!=='same-origin') return res.sendStatus(403);
        token = cookieToken(req.headers);
      }
      if (['/login','/forgot-password','/verify-reset-code','/reset-password','/signup'].includes(path)) {
        if (limited(req.ip+path,20)) return res.status(429).json({error:'Try again in one minute'});
        return next();
      }
      const write = !['GET','HEAD','OPTIONS'].includes(req.method);
      const required = path.endsWith('/check-unlock') || privateReads.has(path) || /^\/groups(?:\/|$)/.test(path) || ['/follow-status','/feed'].includes(path) || (write && !publicWrites.has(path)) || ['/edit-post','/delete-post'].includes(path);
      const user = await lookup(token);
      req.authUser = user?.username;
      req.accountId = user?.id;
      if (required || user) res.set('Cache-Control','private, no-store');
      if (required && !user) return res.status(401).json({error:'Sign in again'});
      if (path==='/api/session') return res.json({username:req.authUser});
      if (path==='/api/logout' && req.method==='POST') {
        await checked(db.from('login_sessions').delete().eq('id',digest(token)));
        disconnect('session:'+digest(token));
        cookie(res,'');
        return res.json({ok:true});
      }
      if (path==='/tatu' && req.method==='POST') {
        if (!req.body) return res.sendStatus(400);
        req.body.username = req.authUser || null;
        if (req.body.event==='app_open') {
          if (limited('open:'+req.ip,120)) return res.sendStatus(429);
          const source = req.body.source === 'mobile' ? 'mobile' : 'web';
          await checked(db.from('app_opens').insert({username:req.authUser || '',source,opened:new Date().toISOString()}));
        }
      }
      if (['/snaps-feed','/get-posts'].includes(path) && req.body) req.body.username=req.authUser || '';
      if (!required) return next();
      if (write && path.startsWith('/profile/') && decodeURIComponent(req.path.split('/')[2]) !== req.authUser)
        return res.status(403).json({error:'Not your profile'});
      return actor(req,res,next);
    } catch { return res.status(503).json({error:'Could not verify session'}); }
  }
  function attach(app,io) {
    sockets=io;
    app.use(guard);
    app.get('/api/admin/opens',async(req,res)=>{
      try {
        const offset = Math.max(0,parseInt(req.query.offset,10)||0);
        const from = new Date(Math.max(Date.now()-90*DAY,Date.parse(req.query.from)||0)).toISOString();
        const until = new Date(Math.min(Date.now(),Date.parse(req.query.until)||Date.now())).toISOString();
        const rows = await checked(db.from('app_opens').select('username,source,opened')
          .gte('opened',from).lte('opened',until).order('opened',{ascending:false}).order('id',{ascending:false}).range(offset,offset+499));
        res.json(rows);
      } catch { res.sendStatus(503); }
    });
    io.use(async(socket,next)=>{
      const token = socket.handshake.auth?.token || (trusted(socket.handshake.headers.origin) && cookieToken(socket.handshake.headers));
      const user = await lookup(token).catch(()=>null);
      if (!user) return next(new Error('Sign in again'));
      socket.handshake.auth.username = socket.data.username = user.username;
      socket.join(['account:'+user.id,'session:'+digest(token)]);
      // Avoid setTimeout's signed 32-bit ceiling for 30-day sessions.
      let expiry;
      function scheduleExpiry() {
        const left=user.expires-Date.now();
        if (left<=0) return socket.disconnect(true);
        expiry=setTimeout(scheduleExpiry,Math.min(left,DAY)).unref();
      }
      scheduleExpiry();
      socket.once('disconnect',()=>clearTimeout(expiry));
      socket.use(async([event,payload],done)=>{
        const current = await lookup(token).catch(()=>null);
        if (current?.username !== user.username) return socket.disconnect(true);
        if (['identify','register'].includes(event) && payload !== user.username) return done(new Error('Invalid identity'));
        if (event==='join_group') {
          const group = await checked(db.from('groups').select('type,payload').eq('id',payload?.groupId).maybeSingle()).catch(()=>null);
          if (!group || (group.type!=='public' && !group.payload?.users?.some(u=>u.user_id===user.username))) return done(new Error('Group access denied'));
        }
        if (['discussion_pin','discussion_mode_change','discussion_user_removed','discussion_room_ended','discussion_delete_message'].includes(event)) {
          const room = await checked(db.from('live_rooms').select('host_username').eq('id',payload?.roomId).maybeSingle()).catch(()=>null);
          if (room?.host_username!==user.username) return done(new Error('Host required'));
          return done();
        }
        if (['username','sender','from','viewerUsername'].some(k=>payload?.[k]!=null && payload[k]!==user.username))
          return done(new Error('Invalid identity'));
        done();
      });
      next();
    });
    setInterval(async()=>{
      try {
        await checked(db.from('login_sessions').delete().lt('expires',new Date().toISOString()));
        await checked(db.from('app_opens').delete().lt('opened',new Date(Date.now()-90*DAY).toISOString()));
      } catch { console.warn('Session cleanup unavailable'); }
    },3600000).unref();
  }
  return {cookie,attach,issue,revoke,lookup,actor,guard};
};

module.exports.trusted = trusted;
