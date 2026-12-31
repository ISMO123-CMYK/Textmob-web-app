const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {register,oldEnough,passed} = require('./ageCheck');
const good = {singleRealFace:true,confident14Plus:true,eyes:['open','closed','open']};

test('Only valid dates on or before the 14th birthday qualify',()=>{
  const today = new Date('2026-12-30');
  assert(oldEnough('2012-12-30',today));
  for (const date of ['2012-12-31','2011-02-29','bad',null]) assert(!oldEnough(date,today));
  for (const result of [null,{}, {...good,eyes:['open','open','open']},{...good,confident14Plus:'true'},{...good,singleRealFace:false}]) assert(!passed(result));
});

test('TextDB submission, reviewer authorization, full frames, one-use token and expiry', async t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'age-test-'));
  const db = await require('../textdb').initTextDb({dir,env:{TEXTDB_DIR:dir,TEXTDB_REMOTE_DIR:path.join(dir,'remote')}});
  t.after(async()=>{await db.stop();fs.rmSync(dir,{recursive:true,force:true})});
  const {data:user} = await db.supabase.from('users').insert([{username:'demo',password:'secret',profile_type:'organisation',fullname:'Demo Person',disabled:false}]).select('*').single();
  const files=new Map();
  const storage={keyId:'fake',appKey:'fake',put:(k,v)=>files.set(k,v),get:k=>files.get(k),delete:k=>files.delete(k),list:()=>Array.from(files.keys(),name=>({name,uploadTimestamp:0}))};
  const app=express();
  app.use(express.json());
  const env={};
  process.env.TEXTDB_ADMIN_PASSWORD='test-admin-only';
  app.use('/blackbaze-admin',require('../textdb/admin').createAdminRouter({}));
  const age=register(app,db.supabase,async messages=>{
    assert.equal(messages[0].content.length,4);
    return JSON.stringify({...good,confident14Plus:verdict});
  },env,storage);
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(r=>server.once('listening',r));
  const call=(url,opts)=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+url,opts);
  assert.equal((await call('age/ticket',{method:'POST'})).status,401);
  process.env.LOUDA_CALL_SECRET='test'.repeat(12);
  const claims=Buffer.from(JSON.stringify({sub:'demo',aud:'textmob-call-login',exp:Date.now()+60000})).toString('base64url');
  const signature=require('node:crypto').createHmac('sha256',process.env.LOUDA_CALL_SECRET).update(claims).digest('base64url');
  const start=async (birth,review)=>{
    const {ticket}=await (await call('age/ticket',{method:'POST',headers:{Authorization:'Bearer '+claims+'.'+signature}})).json();
    return call('age/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,birth,consent:true,review})});
  };
  assert.equal((await start('2024-01-01')).status,400);
  const form=new FormData();
  for(const background of ['red','green','blue'])form.append('frame',new Blob([await sharp({create:{width:420,height:310,channels:3,background}}).jpeg().toBuffer()]),'frame.jpg');
  for (verdict of [false,true]){
    const {token}=await (await start('2000-01-01',verdict?'until-deleted':undefined)).json();
    const check=()=>call('age/check',{method:'POST',headers:{'X-Age-Token':token,'X-Age-Result':'json'},body:form});
    const response=await check();
    assert.equal(response.status,200);
    const result=await response.json();
    assert.equal(result.verified,verdict);
    assert.equal(!!result.link,verdict,JSON.stringify(result));
    if(verdict)assert.match(result.link,/wa.me\/2347087421125/);
    assert.equal((await check()).status,403);
    assert.equal(await age.approved(user.id),verdict);
  }
  assert.equal((await call('admin/faces')).status,403);
  assert.equal(files.size,6);
  for (const bytes of files.values()) assert.equal((await sharp(bytes).metadata()).format,'jpeg');
  const login=await fetch('http://127.0.0.1:'+server.address().port+'/blackbaze-admin/api/login',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:process.env.TEXTDB_ADMIN_PASSWORD})
  });
  const opts={headers:{Authorization:'Bearer '+(await login.json()).token}};
  const rows=await (await call('admin/faces',opts)).json();
  assert.equal(rows.length,2,JSON.stringify(rows));
  assert.equal(rows[0].users.fullname,'Demo Person');
  const url='admin/faces/photo?id='+rows[0].id;
  assert.equal((await call(url)).status,403);
  const {frames}=await (await call(url,opts)).json();
  assert.equal(frames.length,3);
  const meta=await sharp(Buffer.from(frames[0],'base64')).metadata();
  assert.deepEqual([meta.width,meta.height],[420,310]);
  assert.equal(rows[0].expires_at,null);
  assert.ok(rows[1].expires_at);
  // Aging files alone must never remove a submission with the updated consent.
  await db.supabase.from('age_checks').update({expires_at:'2000-01-02'}).eq('id',rows[1].id);
  await age.cleanup();
  assert.equal(files.size,3);
  assert.equal((await call(url,opts)).status,200);
  assert.equal((await call(url,{method:'DELETE'})).status,403);
  assert.equal((await call(url,{...opts,method:'DELETE'})).status,204);
  assert.equal(files.size,0);
  assert.equal((await (await call('admin/faces',opts)).json()).length,0);
  assert.equal(await age.approved(user.id),true);
  await db.supabase.from('age_checks').update({created_at:'2000-01-01',expires_at:'2000-01-02'}).eq('user_id',user.id);
  assert.equal((await (await call('admin/faces',opts)).json()).length,0);
  assert.equal(await age.approved(user.id),false);
  assert.equal((await call(url,opts)).status,404);
});