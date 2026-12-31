const test=require('node:test');
const assert=require('node:assert/strict');
const {sendCode,createMailer}=require('./codeMail');
const env={BREVO_API_KEY:'fixture',BREVO_SENDER_EMAIL:'sender@example.test'};
const to='demo@example.test';

test('only the two code purposes go to the transactional API',async()=>{
  const sent=[];
  const request=async(url,opts)=>{
    assert.equal(url,'https://api.brevo.com/v3/smtp/email');
    assert.equal(opts.headers['api-key'],env.BREVO_API_KEY);
    sent.push(JSON.parse(opts.body));
    return Response.json({messageId:'accepted'},{status:201});
  };
  for(const [purpose,code] of [['verification','457621'],['recovery','2946']]){
    assert.equal(await sendCode(to,purpose,code,{env,request}),true);
    const message=sent.at(-1);
    assert.deepEqual(message.to,[{email:to}]);
    assert.equal(message.sender.name,'Textmob');
    assert.ok(message.textContent.includes(code));
    assert.ok(message.htmlContent.includes(code));
    assert.ok(!message.subject.includes(code));
  }
  assert.equal(await sendCode(to,'activity','2946',{env,request}),false);
  assert.equal(await sendCode('bad@example.test,other@example.test','recovery','2946',{env,request}),false);
  assert.equal(sent.length,2);
});

test('failed requests never issue usable codes',async()=>{
  for(const response of [Response.json({error:'failed'},{status:429}),Response.json({},{status:201})]){
    assert.equal(await sendCode(to,'recovery','1234',{env,request:async()=>response}),false);
  }
  const result=await createMailer(async()=>false)(to,'verification');
  assert.equal(result.status,503);
  assert.equal(result.code,undefined);
});

test('limit delivery requests and expire issued codes after 15 minutes',async()=>{
  let time=0;
  const issue=createMailer(async()=>true,()=>time);
  const first=await issue(to,'recovery');
  assert.match(first.code,/^\d{4}$/);
  assert.equal(first.expiresAt,900000);
  assert.equal((await issue(to,'verification')).status,429);
  for(let i=1;i<6;i++){
    time+=60000;
    assert.match((await issue(to,'verification')).code,/^\d{6}$/);
  }
  time+=60000;
  assert.equal((await issue(to,'verification')).status,429);
  time=3600001;
  assert.ok((await issue(to,'recovery')).code);
});
