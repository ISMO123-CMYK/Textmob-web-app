'use strict';
const el = id => document.getElementById(id);
const video = document.querySelector('video');
const photos = [];
let token;
const ticket = location.hash.slice(1);
history.replaceState(null,'',location.pathname);
function show(id, step, title, hint) {
  for (const key of ['form','camera','done']) el(key).hidden = id !== key;
  el('cancel').hidden = id !== 'camera';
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
  photos.length = 0;
}
function reset(error) {
  stop();
  clearPhotos();
  if (token) {
    show('form','Check ended','Return to Account Center','Start a new age check there to try again.');
    el('form').hidden = true;
    el('done').hidden = false;
    el('notice').textContent = error.message;
    return;
  }
  show('form','2 of 3 · Face verification','Confirm your age','Verification is available from age 14.');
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
  if (route === 'start' ? !data.token || !data.manualReview : data.status !== 'pending') {
    throw Error('We couldn’t confirm the result. Please try again.');
  }
  return data;
}
async function openCamera() {
  clearPhotos();
  show('camera','2 / 3 · Blink','Look straight ahead','Close your eyes for one second when prompted, then open them again.');
  el('capture').disabled = true;
  el('cue').textContent = 'Opening camera…';
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:960}},audio:false});
    await video.play();
    el('cue').textContent = 'Center your face';
    el('capture').disabled = false;
  } catch { reset(Error('Allow front camera access in your browser, then try again.')); }
}
el('form').onsubmit = async e => {
  e.preventDefault();
  el('start').disabled = true;
  try {
    const result = await post('start', JSON.stringify({
      ticket,review:el('form').dataset.review,birth:el('birth').value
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
      if (!blob) throw Error('Camera unavailable. Try again.');
      photos.push(blob);
    }
    stop();
    show('sending','2 of 3 · Sending','Sending photos…','Please keep this page open.');
    const body = new FormData();
    for (const photo of photos) body.append('frame',photo,'photo.jpg');
    const result = await post('check',body,{'X-Age-Token':token,'X-Age-Result':'manual'});
    clearPhotos();
    show('done','2 of 3 · Face review','Photos under review',result.message);
  } catch (error) { reset(error); }
};
