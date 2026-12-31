// Run with the repository's Playwright dev dependency and Chromium headless shell.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');

test('Web camera flow uses full frames, releases the camera and gates WhatsApp',async t=>{
  const {chromium}=require('../mobile/node_modules/playwright');
  const app=express();
  const client = path.resolve(__dirname,'../client');
  app.get('/verify-age',(req,res)=>res.sendFile(path.join(client,'verify-age.html')));
  app.get('/src/ageCamera.js',(req,res)=>res.sendFile(path.join(client,'src/ageCamera.js')));
  app.get('/asilfcismail',(req,res)=>res.cookie('__Host-dashboard','sample',{secure:true,httpOnly:true,sameSite:'strict',path:'/'}).sendFile(require('node:path').resolve(__dirname,'../asilfcismail.html')));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(resolve=>server.once('listening',resolve));
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_SHELL,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:760}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let submitted=false;
  await page.route('https://asilfcismail.onrender.com/api/age/start',route=>route.fulfill({json:{token:'test'}}));
  await page.route('https://asilfcismail.onrender.com/api/age/check',route=>{
    submitted=true;
    assert.equal(route.request().headers()['x-age-result'],'json');
    return route.fulfill({json:{verified:true,link:'https://wa.me/2347087421125'}});
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/verify-age#demo');
  assert.equal(new URL(page.url()).hash,'');
  await page.fill('#birth','2000-01-01');
  await page.check('[type=checkbox]');
  await page.click('#start');
  await page.click('#capture');
  const ratio=await page.evaluate(()=>{const v=document.querySelector('video');return v.videoWidth/v.videoHeight});
  await page.waitForSelector('#send');
  assert.equal(await page.locator('#frames img').count(),3);
  assert.equal(await page.evaluate(()=>document.querySelector('video').srcObject),null);
  assert.equal(await page.isVisible('#pay'),false);
  assert.equal(submitted,false);
  const frame=await page.locator('#frames img').first().evaluate(async img=>{await img.decode();return img.naturalWidth/img.naturalHeight});
  assert(Math.abs(frame-ratio)<.01);
  await page.click('#send');
  await page.waitForSelector('#pay');
  assert.equal(await page.getAttribute('#pay','href'),'https://wa.me/2347087421125');
  assert.deepEqual(errors,[]);

  for (const response of [{status:422,body:''},{json:{verified:false,error:'Please retry.'}},{json:{}}]) {
    await page.route('https://asilfcismail.onrender.com/api/age/check',route=>route.fulfill(response),{times:1});
    await page.evaluate(()=>document.getElementById('send').onclick());
    await page.waitForSelector('#notice:not(:empty)');
    assert.equal(await page.isVisible('#pay'),false);
    assert.doesNotMatch(await page.textContent('#notice'),/SyntaxError|JSON/);
  }
  assert.deepEqual(errors,[]);

  // Isolate the real dashboard tab from unrelated chart and app-version services.
  await page.route('https://**/*',route=>route.abort());
  await page.route('**/api/**',async route=>{
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/admin/faces')) {
      if (!(await route.request().allHeaders()).cookie?.includes('__Host-dashboard=sample')) return route.fulfill({status:403});
      if (url.pathname.endsWith('/photo') && route.request().method()==='DELETE')
        return route.fulfill({status:204});
      if (url.pathname.endsWith('/photo')) return route.fulfill({json:{frames:Array(3).fill('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')}});
      return route.fulfill({json:[{id:'demo',user_id:'123',status:'passed',created_at:new Date().toISOString(),users:{fullname:'Demo Person',username:'demo',profile_type:'organisation'}}]});
    }
    return route.fulfill({json:[]});
  });
  await page.setViewportSize({width:1250,height:850});
  await page.goto('http://127.0.0.1:'+server.address().port+'/asilfcismail');
  await page.evaluate(()=>document.getElementById('loading').remove());
  await page.click('[data-tab="faces"]',{timeout:10000});
  await page.click('#reviewAccess [type=submit]');
  await page.waitForSelector('#faceList summary',{timeout:10000});
  assert.match(await page.textContent('#faceList summary'),/Demo Person · @demo · organisation · ID 123/);
  await page.click('#faceList summary');
  await page.waitForSelector('#faceList img',{timeout:10000});
  assert.equal(await page.locator('#faceList img').count(),3);
  await page.selectOption('#faceStatus','failed');
  assert.equal(await page.isVisible('#faceList summary'),false);
  await page.selectOption('#faceStatus','passed');
  await page.fill('#faceSearch','demo');
  await page.click('#faceList summary');
  await page.waitForSelector('#faceList img');
  page.once('dialog',dialog=>dialog.accept());
  await page.click('#faceList button');
  await page.waitForSelector('#faceList details',{state:'detached'});
  await page.click('#reviewAccess [type=button]');
  assert.equal(await page.locator('#faceList img').count(),0);
  assert.equal(await page.locator('input[type=password]').count(),0);
  assert.deepEqual(errors,[]);
});