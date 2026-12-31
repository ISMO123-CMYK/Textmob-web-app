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
  await page.route('https://asilfcismail.onrender.com/api/age/start',route=>route.fulfill({json:{token:'test',manualReview:true}}));
  await page.route('https://asilfcismail.onrender.com/api/age/check',async route=>{
    const body=route.request().postDataBuffer();
    const sizes=[];
    for(let pos=body.indexOf(Buffer.from([255,216,255]));pos>=0;){
      const end=body.indexOf(Buffer.from([255,217]),pos)+2;
      const {width,height}=await require('sharp')(body.subarray(pos,end)).metadata();
      sizes.push(width/height);
      pos=body.indexOf(Buffer.from([255,216,255]),end);
    }
    submitted=sizes;
    assert.equal(route.request().headers()['x-age-result'],'manual');
    return route.fulfill({json:{status:'pending',message:'A reviewer will check your photos.'}});
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/verify-age#demo');
  assert.equal(new URL(page.url()).hash,'');
  await page.fill('#birth','2000-01-01');
  assert.equal(await page.locator('[type=checkbox]').count(),0);
  await page.click('#start');
  assert.equal(submitted,false);
  await page.waitForSelector('#capture:enabled');
  const ratio=await page.evaluate(()=>{const v=document.querySelector('video');return v.videoWidth/v.videoHeight});
  assert.equal(await page.textContent('#capture'),'Start scan and submit');
  await page.click('#capture');
  await page.waitForSelector('#done');
  assert.equal(submitted.length,3);
  assert(submitted.every(value=>Math.abs(value-ratio)<.01));
  assert.equal(await page.locator('#frames, #send, img, [href*="wa.me"]').count(),0);
  assert.equal(await page.evaluate(()=>document.querySelector('video').srcObject),null);
  assert.match(await page.textContent('#hint'),/reviewer/);
  assert.deepEqual(errors,[]);

  // Isolate the real dashboard tab from unrelated chart and app-version services.
  await page.route('https://**/*',route=>route.abort());
  let reviewStatus='pending';
  await page.route('**/api/**',async route=>{
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/admin/faces')) {
      if (!(await route.request().allHeaders()).cookie?.includes('__Host-dashboard=sample')) return route.fulfill({status:403});
      if(url.pathname.endsWith('/decision')){
        reviewStatus=route.request().postDataJSON().decision;
        return route.fulfill({json:{status:reviewStatus}});
      }
      if (url.pathname.endsWith('/photo') && route.request().method()==='DELETE')
        return route.fulfill({status:204});
      if (url.pathname.endsWith('/photo')) return route.fulfill({json:{frames:Array(3).fill('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')}});
      return route.fulfill({json:[{id:'demo',user_id:'123',status:reviewStatus,created_at:new Date().toISOString(),users:{fullname:'Demo Person',username:'demo',profile_type:'organisation'}}]});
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
  page.once('dialog',d=>d.accept());
  await page.getByText('Approve for payment',{exact:true}).click();
  await page.waitForSelector('#faceList summary:has-text("approved")');
  assert.equal(reviewStatus,'approved');
  await page.selectOption('#faceStatus','failed');
  assert.equal(await page.isVisible('#faceList summary'),false);
  await page.selectOption('#faceStatus','approved');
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