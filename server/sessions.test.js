const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const express=require('express');
const {Engine}=require('../textdb/engine');
const {TextDbClient}=require('../textdb/shim');
const sessions=require('./sessions');

test('TextDB sessions survive reopening, bind private routes and revoke on logout',async t=>{
  const file=join(mkdtempSync(join(tmpdir(),'tm-session-')),'db.sqlite');
  let engine=new Engine(file);
  const connect=()=>new TextDbClient({engine,ns:'main',ready:Promise.resolve()});
  const user={id:'42',username:'cara',disabled:false};
  engine.createTable('users',{username:'text',disabled:'bool'});
  engine.insertRows('users',[user]);
  const token=await sessions(connect()).issue(user);
  assert.notEqual(engine.rawAll('SELECT id FROM login_sessions')[0].id,token);
  engine.db.close();
  engine=new Engine(file);
  const db=connect(),auth=sessions(db);
  assert.equal((await auth.lookup(token)).username,'cara');
  const app=express();
  app.use(express.json());
  auth.attach(app,{use(){}});
  app.use((req,res)=>res.json({actor:req.authUser}));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();engine.db.close()});
  await new Promise(resolve=>server.once('listening',resolve));
  const request=(path,body,headers={authorization:'Bearer '+token})=>fetch('http://127.0.0.1:'+server.address().port+path,{
    method:body?'POST':'GET',body:JSON.stringify(body),headers:{'content-type':'application/json',...headers}
  });
  assert.equal((await request('/api/session',undefined,{})).status,401);
  assert.equal((await request('/api/session',undefined,{cookie:'__Host-textmob='+token,origin:'https://textmob.web.app'})).status,200);
  assert.equal((await request('/api/session',undefined,{cookie:'__Host-textmob='+token,origin:'https://untrusted.invalid'})).status,403);
  assert.equal((await request('/api/asilfcismail/data')).status,401);
  assert.equal((await request('/api/admin/opens')).status,401);
  assert.equal((await request('/profile/someone/update',{})).status,403);
  assert.equal((await request('/edit-post',{username:'someone'})).status,403);
  assert.equal((await request('/post-viewers?username=someone')).status,403);
  assert.equal((await request('/get-notifications?username=cara',undefined,{})).status,401);
  assert.equal((await request('/follow',{username:'someone',currentUsername:'cara'})).status,200);
  assert.equal((await request('/tatu',{event:'app_open',source:'mobile',username:'someone'})).status,200);
  assert.equal((await request('/tatu',{event:'app_open',username:'someone'},{})).status,200);
  assert.deepEqual(engine.rawAll('SELECT username,source FROM app_opens').map(r=>[r.username,r.source]),[['cara','mobile'],['','web']]);
  assert.equal((await request('/api/logout',{})).status,200);
  assert.equal(await auth.lookup(token),null);
  const other=await auth.issue(user);
  await auth.revoke(user.id);
  assert.equal(await auth.lookup(other),null);
});

test('upgrading a credential returns and replicates the new row even when the filter changes',async t=>{
  const engine=new Engine(':memory:');
  t.after(()=>engine.db.close());
  const db=new TextDbClient({engine,ns:'main',ready:Promise.resolve()});
  engine.createTable('users',{password:'text'});
  engine.insertRows('users',[{id:'user',password:'before'}]);
  const result=await db.from('users').update({password:'after'}).eq('id','user').eq('password','before').select('id').single();
  assert.equal(result.data?.id,'user');
  const rows=engine.rawAll('SELECT payload FROM __outbox WHERE tbl=?',['users']);
  assert.equal(JSON.parse(rows[0].payload).password,'after');
  const stale=await db.from('users').update({password:'invalid'}).eq('password','before').select('id').single();
  assert(stale.error);
  assert.equal(engine.rawAll('SELECT password FROM users')[0].password,'after');
});

test('old signed logins migrate once and cannot outlive revocation', async t=>{
  const engine=new Engine(':memory:');
  t.after(()=>engine.db.close());
  const db=new TextDbClient({engine,ns:'main',ready:Promise.resolve()});
  engine.createTable('users',{username:'text',disabled:'bool',created_at:'text'});
  engine.insertRows('users',[{id:'1',username:'cara',disabled:false,created_at:'2020-01-01T00:00:00Z'}]);
  const auth=sessions(db);
  const app=express();
  app.use(express.json());
  auth.attach(app,{use(){}});
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(resolve=>server.once('listening',resolve));
  const previous=process.env.LOUDA_CALL_SECRET;
  t.after(()=>{if(previous===undefined)delete process.env.LOUDA_CALL_SECRET;else process.env.LOUDA_CALL_SECRET=previous});
  process.env.LOUDA_CALL_SECRET=require('node:crypto').randomBytes(32).toString('hex');
  const {createLoginSession}=require('./loudaCalls');
  function exchange(token,username='cara',web=false) {
    return fetch('http://127.0.0.1:'+server.address().port+'/api/session/upgrade',{
      method:'POST',headers:{authorization:'Bearer '+token,'Content-Type':'application/json',
        ...(web?{'X-Textmob-Web':'1',origin:'https://textmob.web.app'}:{})},body:JSON.stringify({username})
    });
  }
  const old=createLoginSession('cara');
  assert.equal((await exchange('cara')).status,401);
  assert.equal((await exchange(old,'other')).status,401);
  assert.equal((await exchange(old+'x')).status,401);
  const response=await exchange(old);
  assert.equal(response.status,200);
  const native=await response.json();
  assert.equal((await auth.lookup(native.callSession)).username,'cara');
  assert.equal((await exchange(old)).status,401);
  const webResponse=await exchange(createLoginSession('cara'),'cara',true);
  assert.equal(webResponse.status,200);
  assert.match(webResponse.headers.get('set-cookie'),/HttpOnly/);
  assert.deepEqual(await webResponse.json(),{username:'cara'});
  const unused=createLoginSession('cara');
  await auth.revoke('1');
  assert.equal((await exchange(unused)).status,401);
  assert.equal(await auth.lookup(native.callSession),null);
});
