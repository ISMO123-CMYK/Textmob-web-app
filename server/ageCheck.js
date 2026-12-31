const {emailStatus} = require('./emailVerification');
const crypto = require('node:crypto');
const multer = require('multer');
const sharp = require('sharp');
const { B2Storage } = require('../textdb/b2');
const DAY = 86400000;
const prefix = 'age-checks/v1/';
const reviewPrefix = prefix + 'review/';

function oldEnough(date, now = new Date()) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return false;
  const birth = new Date(date);
  return Number.isFinite(+birth) && birth.toISOString().startsWith(date) &&
    now.getUTCFullYear() - birth.getUTCFullYear() - (now.toISOString().slice(5,10) < date.slice(5) ? 1 : 0) >= 14;
}

function register(app, db, notify, env = process.env, storage = new B2Storage({
  keyId: env.TEXTDB_B2_KEY_ID, appKey: env.TEXTDB_B2_APP_KEY, bucket: env.FACES_B2_BUCKET || env.TEXTDB_B2_BUCKET || 'textdb'
})) {
  const ready = storage.keyId && storage.appKey;
  const photoNames = name => [0,1,2].map(i => name + '/' + i + '.jpg');
  const tickets = new Map(), sessions = new Map(), attempts = new Map();
  const endpoint = fn => async (req,res) => {
    res.set('Cache-Control','no-store');
    try {
      if (!ready) return res.status(503).json({error:'Age checks are temporarily unavailable.'});
      await fn(req,res);
    } catch {
      res.status(503).json({error:'Could not complete the check. Please try again later.'});
    }
  };
  function limited(id, max) {
    let entry = attempts.get(id);
    if (!entry || entry.until < Date.now()) {
      entry = {count:0, until:Date.now()+600000};
      attempts.set(id,entry);
    }
    return ++entry.count > max;
  }
  const admin = (req,res,next) => {
    const header = req.get('Authorization') || '';
    if (!header.startsWith('Bearer ') || !require('../textdb/admin').verifyToken(header.slice(7)))
      return res.status(403).json({error:'Sign in to TextDB Admin first.'});
    next();
  };
  const visible = query => query.neq('photo_key','').or('expires_at.is.null,expires_at.gt.'+new Date().toISOString());
  async function state(id) {
    const {data,error} = await db.from('age_checks').select('*').eq('user_id',id)
      .order('created_at',{ascending:false}).limit(1);
    if (error) throw error;
    const row = data?.[0];
    if (row?.status === 'approved' && Date.parse(row.reviewed_at) + DAY > Date.now()) {
      const paid = await db.from('verification_requests').select('id').eq('user_id',id)
        .eq('status','ACCEPTED').gt('verified_until',new Date().toISOString())
        .gte('updated_at',row.reviewed_at).limit(1);
      if (paid.error) throw paid.error;
      if (paid.data?.length) return {status:'complete'};
      return {status:'approved', payUntil:new Date(Date.parse(row.reviewed_at)+DAY).toISOString()};
    }
    if (row?.status === 'pending' && row.photo_key && (!row.expires_at || Date.parse(row.expires_at)>Date.now()))
      return {status:'pending'};
    return {status:row?.status === 'declined' ? 'declined' : 'new'};
  }
  async function approved(id) {
    return !!(ready && id && (await emailStatus(db,id)).verified && (await state(id)).status === 'approved');
  }
  app.get('/api/age/status',endpoint(async(req,res)=>{
    if (!req.authUser || !req.accountId) return res.status(401).json({error:'Please sign in again.'});
    if (!(await emailStatus(db,req.accountId)).verified) return res.json({status:'email'});
    const result = await state(req.accountId);
    if (result.status === 'approved') result.link = 'https://wa.me/2347087421125?text='+
      encodeURIComponent('Verification payment for @'+req.authUser+' · ₦1,000 for 30 days');
    res.json(result);
  }));
  const cleanup = async () => {
    if (!ready) return;
    await db.from('age_checks').delete().lt('expires_at',new Date().toISOString());
    const {data:records,error} = await db.from('age_checks').select('photo_key').is('expires_at',null);
    const retained = new Set(records?.map(row=>row.photo_key));
    for (const file of await storage.list(prefix)) {
      if (file.uploadTimestamp > Date.now()-DAY) continue;
      if (file.name.startsWith(reviewPrefix)) {
        const key = file.name.slice(0,file.name.lastIndexOf('/'));
        if (error || !records || retained.has(key)) continue;
      }
      await storage.delete(file.name);
    }
  };
  setInterval(() => {
    for (const map of [tickets,sessions,attempts]) for (const [id,item] of map)
      if (item.until < Date.now()) map.delete(id);
  },60000).unref();
  const purge = () => cleanup().catch(()=>console.warn('Age check cleanup failed'));
  setInterval(purge,3600000).unref();
  setTimeout(purge,30000).unref();

  // Older mobile releases open this URL with the ticket in the fragment.
  app.get('/verify-age', (req,res)=>res.redirect(302,'https://textmob.web.app/verify-age'));
  app.post('/api/age/ticket',endpoint(async(req,res)=>{
    const username = req.authUser || require('./loudaCalls').readLoginSession(req.get('Authorization'));
    if (!username) return res.status(401).json({error:'Sign in again to verify your age.'});
    if (limited('ticket:'+username,10)) return res.status(429).json({error:'Too many attempts. Wait ten minutes.'});
    const ticket = crypto.randomBytes(32).toString('hex');
    tickets.set(ticket,{username,until:Date.now()+300000});
    res.json({ticket});
  }));
  app.post('/api/age/start',endpoint(async(req,res)=>{
    const {ticket,birth} = req.body || {};
    const entry = tickets.get(ticket);
    if (!entry || entry.until < Date.now()) return res.status(403).json({error:'Return to Account Center and start your check again.'});
    if (!oldEnough(birth)) return res.status(400).json({error:'You must be at least 14.'});
    tickets.delete(ticket);
    const {username} = entry;
    const {data:user} = await db.from('users').select('id,username,profile_type,disabled').eq('username',username).single();
    if (!user || String(user.disabled)==='true' || user.profile_type?.toLowerCase()!=='organisation')
      return res.status(403).json({error:'An active Organisation account is required.'});
    if (!(await emailStatus(db,user.id)).verified) return res.status(403).json({error:'Verify your email in Account Center first.'});
    const current = await state(user.id);
    if (['pending','approved'].includes(current.status)) return res.status(409).json({error:'Check your review status in Account Center.'});
    if (limited('user:'+user.id,3)) return res.status(429).json({error:'Too many attempts. Wait ten minutes.'});
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token,{id:user.id,username,review:req.body.review==='until-deleted',until:Date.now()+300000});
    res.json({token,manualReview:true});
  }));
  const upload = multer({limits:{fileSize:1000000,files:3,fields:0}}).array('frame',3);
  app.post('/api/age/check', (req,res,next)=>{
    const token = req.get('X-Age-Token');
    const session = sessions.get(token);
    sessions.delete(token);
    if (!session || session.until < Date.now()) return res.status(403).json({error:'Session expired. Start again.'});
    req.ageSession = session;
    upload(req,res,err=>err ? res.status(400).json({error:'Could not read the photos. Please retake them.'}) : next());
  },endpoint(async(req,res)=>{
    const {id,review} = req.ageSession;
    if (req.files?.length !== 3) return res.status(400).json({error:'Three clear camera photos are required.'});
    // Older camera pages treat every 2xx response as permission to pay.
    const unconfirmed = error => res.status(req.get('X-Age-Result') === 'json' ? 200 : 422)
      .json({verified:false,error});
    const frames = [];
    for (const file of req.files) {
      const img = sharp(file.buffer,{limitInputPixels:4000000});
      const meta = await img.metadata();
      if (meta.format !== 'jpeg' || Math.min(meta.width,meta.height)<240) return res.status(400).json({error:'Three clear camera photos are required.'});
      frames.push((await img.rotate().resize({width:1280,height:1280,fit:'inside',withoutEnlargement:true}).jpeg().toBuffer()).toString('base64'));
    }
    if (new Set(frames).size!==3) return unconfirmed('The camera captured repeated photos. Keep the camera active and follow each prompt.');
    if (!(await emailStatus(db,id)).verified) return res.status(403).json({error:'Verify your email in Account Center first.'});
    const current = await state(id);
    if (['pending','approved'].includes(current.status)) return res.status(409).json({error:'Check your review status in Account Center.'});
    const name = (review ? reviewPrefix : prefix) + crypto.randomUUID();
    const names = photoNames(name);
    try {
      for (const [i,frame] of frames.entries()) {
        await storage.put(names[i], Buffer.from(frame,'base64'));
      }
      const {error} = await db.from('age_checks').insert([{
        id:crypto.randomUUID(), user_id:id, photo_key:name, status:'pending', reviewed_at:null,
        created_at:new Date().toISOString(), expires_at:review ? null : new Date(Date.now()+DAY).toISOString()
      }]);
      if (error) throw error;
    } catch (error) {
      await Promise.allSettled(names.map(file => storage.delete(file)));
      throw error;
    }
    const message = 'A reviewer will check your photos. We’ll notify you when you’re eligible to pay.';
    if (req.get('X-Age-Result') !== 'manual') return res.status(422).json({verified:false,error:message});
    res.status(202).json({status:'pending',message});
  }));
  app.post('/api/admin/faces/decision',admin,endpoint(async(req,res)=>{
    const {id,decision} = req.body || {};
    if (typeof id !== 'string' || !['approved','declined'].includes(decision)) return res.sendStatus(400);
    const {data:row} = await visible(db.from('age_checks').select('user_id,photo_key,users(username)')
      .eq('id',id).eq('status','pending')).single();
    if (!row?.users?.username) return res.sendStatus(409);
    if (decision==='approved' && !(await emailStatus(db,row.user_id)).verified)
      return res.status(409).json({error:'The account needs to verify its current email first.'});
    const reviewed_at = new Date().toISOString();
    const {data,error} = await db.from('age_checks').update({status:decision,reviewed_at})
      .eq('id',id).eq('status','pending').eq('photo_key',row.photo_key).select('id');
    if (error) throw error;
    if (!data?.length) return res.sendStatus(409);
    const ok = decision === 'approved';
    await notify(row.users.username,'verification',{
      title:ok ? 'You’re eligible to pay' : 'Age check update',
      msg:ok ? 'Your age check was approved. Open Account Center → Verification to pay ₦1,000 within 24 hours.'
        : 'Your age check was not approved. You can submit new photos in Account Center → Verification.',
      link:'/accountscenter#verification'
    });
    res.json({status:decision});
  }));
  app.get('/api/admin/faces',admin,endpoint(async(req,res)=>{
    const {data,error} = await visible(db.from('age_checks')
      .select('id,user_id,status,created_at,expires_at,users(username,fullname,profile_type)')).order('created_at',{ascending:false});
    if (error) throw error;
    res.json(data);
  }));
  app.get('/api/admin/faces/photo',admin,endpoint(async(req,res)=>{
    if (typeof req.query.id !== 'string') return res.sendStatus(400);
    const {data:record} = await visible(db.from('age_checks').select('photo_key').eq('id',req.query.id)).single();
    const name = record?.photo_key;
    if (!name?.startsWith(prefix)) return res.sendStatus(404);
    const photos = await Promise.all(photoNames(name).map(file => storage.get(file)));
    if (photos.some(photo => !photo)) return res.sendStatus(404);
    res.json({frames:photos.map(photo => photo.toString('base64'))});
  }));
  app.delete('/api/admin/faces/photo',admin,endpoint(async(req,res)=>{
    if (typeof req.query.id !== 'string') return res.sendStatus(400);
    const {data:record} = await visible(db.from('age_checks').select('photo_key,created_at,reviewed_at,status').eq('id',req.query.id)).single();
    if (!record?.photo_key?.startsWith(prefix)) return res.sendStatus(404);
    if (record.status === 'pending') return res.status(409).json({error:'Decide this review before deleting photos.'});
    for (const name of photoNames(record.photo_key)) await storage.delete(name);
    // Preserve only the payment eligibility record until its original deadline.
    const {error} = await db.from('age_checks').update({
      photo_key:'',expires_at:new Date(Date.parse(record.reviewed_at || record.created_at)+DAY).toISOString()
    }).eq('id',req.query.id);
    if (error) throw error;
    res.sendStatus(204);
  }));
  return {approved,admin,cleanup};
}
module.exports = {register,oldEnough};
