'use strict';
const el = id => document.getElementById(id);
const video = document.querySelector('video');
const photos = [];
let token;
const ticket = location.hash.slice(1);
history.replaceState(null,'',location.pathname);
function show(id, step, title, hint) {
  for (const key of ['form','camera','review','pay']) el(key).hidden = id !== key;
  el('cancel').hidden = !['camera','review'].includes(id);
  el('step').textContent = step;
  el('title').textContent = title;
  el('hint').textContent = hint;
  el('notice').textContent = '';
}
function stop() {
  video.srcObject?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
}
function clearPhotos() {
  for (const img of el('frames').children) URL.revokeObjectURL(img.src);
  el('frames').replaceChildren();
  photos.length = 0;
}
function reset(error) {
  stop();
  clearPhotos();
  if (token) {
    show('form','Check ended','Return to Account Center','Start a new age check there to try again.');
    el('form').hidden = true;
    el('notice').textContent = error.message;
    return;
  }
  show('form','1 / 3 · Account','Confirm your age','Verification is available from age 14.');
  el('notice').textContent = error.message;
}
window.addEventListener('pagehide',()=>{stop();clearPhotos()});
el('cancel').onclick = () => location.reload();
async function post(route,body,headers) {
  const res = await fetch('https://asilfcismail.onrender.com/api/age/'+route,{method:'POST',body,headers});
  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object') {
    throw Error(res.status === 429 ? 'Too many attempts. Wait ten minutes.' : 'We couldn’t get a complete response. Please try again.');
  }
  if (!res.ok || data.verified === false) {
    throw Error(typeof data.error === 'string' ? data.error : 'Check failed. Please try again.');
  }
  if (route === 'start' ? !data.token : data.verified !== true || !data.link?.startsWith('https://wa.me/')) {
    throw Error('We couldn’t confirm the result. Please try again.');
  }
  return data;
}
function guide() {
  const scale = Math.min(video.clientWidth/video.videoWidth,video.clientHeight/video.videoHeight);
  const height = scale*Math.min(video.videoHeight*.8,video.videoWidth*1.15);
  el('oval').style.height = height+'px';
  el('oval').style.width = height*.76+'px';
}
window.addEventListener('resize',guide);
async function openCamera() {
  clearPhotos();
  show('camera','2 / 3 · Blink','Look straight ahead','Close your eyes for one second when prompted, then open them again.');
  el('capture').disabled = true;
  el('cue').textContent = 'Opening camera…';
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:960}},audio:false});
    await video.play();
    guide();
    el('cue').textContent = 'Center your face';
    el('capture').disabled = false;
  } catch { reset(Error('Allow front camera access in your browser, then try again.')); }
}
el('form').onsubmit = async e => {
  e.preventDefault();
  el('start').disabled = true;
  try {
    const result = await post('start', JSON.stringify({
      ticket,review:el('form').dataset.review,birth:el('birth').value,consent:el('form').querySelector('[type=checkbox]').checked
    }),{'Content-Type':'application/json'});
    token = result.token;

    await openCamera();
  } catch (error) { reset(error); }
  finally { el('start').disabled = false; }
};
el('capture').onclick = async () => {
  el('capture').disabled = true;
  const canvas = document.createElement('canvas');
  const factor = Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
  canvas.width = video.videoWidth*factor;
  canvas.height = video.videoHeight*factor;
  try {
    for (const [cue,ms,color] of [['Keep eyes open',1600,'white'],['Close eyes for one second',750,'orange'],['Open your eyes',1700,'#36fdb2']]) {
      el('cue').textContent = cue;
      el('oval').style.borderColor = color;
      await new Promise(resolve=>setTimeout(resolve,ms));
      if (document.hidden || !video.srcObject || video.paused) throw Error('Camera paused. Try again.');
      canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
      const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.84));
      const img = new Image();
      img.alt = cue;
      img.src = URL.createObjectURL(blob);
      el('frames').append(img);
      photos.push(blob);
    }
    stop();
    show('review','2 / 3 · Review','Review your photos','Check that your eyes are open, closed, then open again. Retake the photos if needed.');
  } catch (error) { reset(error); }
};
el('retry').onclick = openCamera;
el('send').onclick = async () => {
  el('retry').disabled = el('send').disabled = true;
  el('cancel').hidden = true;
  el('send').textContent = 'Checking age and blink…';
  try {
    const body = new FormData();
    for (const photo of photos) body.append('frame',photo,'photo.jpg');
    const result = await post('check',body,{'X-Age-Token':token,'X-Age-Result':'json'});
    clearPhotos();
    el('pay').href = result.link;
    show('pay','3 / 3 · Payment','Age check passed','Continue within 24 hours. Our team confirms payment on WhatsApp before activating your badge for 30 days · ₦1,000.');
  } catch (error) { reset(error); }
  finally {
    el('retry').disabled = el('send').disabled = false;
    el('send').textContent = 'Submit full photos';
  }
};
