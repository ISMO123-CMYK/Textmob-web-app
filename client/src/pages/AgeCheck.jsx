import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../config/api';

const prompts = ['Keep your eyes open', 'Close your eyes for one second', 'Open your eyes again'];
const primary = 'block w-full rounded-xl bg-brand-600 p-3 text-center font-bold text-white disabled:opacity-50';
const stop = stream => stream?.getTracks().forEach(track => track.stop());

export default function AgeCheck({ onClose }) {
  const video = useRef(null);
  const controller = useRef(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [cue, setCue] = useState('');
  const [frames, setFrames] = useState([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    return () => request.abort();
  }, []);
  useEffect(() => () => frames.forEach(f => URL.revokeObjectURL(f.url)), [frames]);
  useEffect(() => {
    if (!token || frames.length || link) return;
    const player = video.current;
    let disposed = false;
    function interrupted() {
      if (document.hidden) {
        stop(player.srcObject);
        setError('Camera paused. Start again when ready.');
        setToken('');
      }
    }
    document.addEventListener('visibilitychange', interrupted);
    async function open() {
      const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280}},audio:false});
      if (disposed) return stop(stream);
      player.srcObject = stream;
      await player.play();
      if (!disposed) setReady(true);
    }
    open().catch(() => {
      if (!disposed) { setError('Allow camera access, then try again.'); setToken(''); }
    });
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', interrupted);
      stop(player.srcObject);
      player.srcObject = null;
      setReady(false);
    };
  }, [token, frames, link]);

  async function post(route, body, headers) {
    const response = await fetch(API_BASE_URL+'/api/age/'+route, {
      method:'POST', credentials:'include', signal:controller.current.signal, body, headers
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.verified === false)
      throw Error(data?.error || 'We couldn’t complete the check. Please try again.');
    return data;
  }
  async function run(action) {
    setError('');
    setBusy(true);
    try { await action(); }
    catch (e) { setFrames([]); setToken(''); setError(e.message); }
    finally { setBusy(false); setCue(''); }
  }
  function start(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      const {ticket} = await post('ticket');
      if (!ticket) throw Error('Please sign in again.');
      const result = await post('start',JSON.stringify({ticket,review:'until-deleted',birth:form.get('birth'),consent:form.has('agree')}),{'Content-Type':'application/json'});
      if (!result.token) throw Error('Please start again.');
      setToken(result.token);
    });
  }
  async function capture() {
    const player = video.current;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,1280/Math.max(player.videoWidth,player.videoHeight));
    canvas.width = player.videoWidth*scale;
    canvas.height = player.videoHeight*scale;
    const photos = [];
    for (const [i,prompt] of prompts.entries()) {
      setCue(prompt);
      await new Promise(resolve => setTimeout(resolve,[1600,750,1700][i]));
      if (!player.srcObject || player.paused || document.hidden) throw Error('Camera paused. Please try again.');
      canvas.getContext('2d').drawImage(player,0,0,canvas.width,canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.84));
      if (!blob) throw Error('Please retake the photos.');
      photos.push(blob);
    }
    if (player.srcObject) setFrames(photos.map(blob => ({blob,url:URL.createObjectURL(blob)})));
  }
  async function send() {
    const body = new FormData();
    for (const {blob} of frames) body.append('frame',blob,'photo.jpg');
    const result = await post('check',body,{'X-Age-Token':token,'X-Age-Result':'json'});
    if (result.verified !== true || !result.link?.startsWith('https://wa.me/')) throw Error('Please start again.');
    setLink(result.link);
    setFrames([]);
  }
  const step = link ? 3 : token ? 2 : 1;
  return <section className="mx-auto max-w-lg space-y-4 rounded-2xl border border-gray-200 bg-white p-5 text-sm text-gray-700 shadow-sm">
    <div className="flex justify-between text-xs font-semibold text-brand-700">
      <span>Verification · {step} of 3</span><button type="button" onClick={onClose}>Back to account</button>
    </div>
    <div className="flex gap-1">{[1,2,3].map(i=><div key={i} className={'h-1 grow rounded '+(i<=step?'bg-brand-600':'bg-gray-100')}/>)}</div>
    <h2 className="text-xl font-bold text-gray-900">{link?'Age confirmed':frames.length?'Review your photos':token?'Follow the prompts':'Confirm your age'}</h2>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {link ? <>
      <p>Continue within 24 hours. Verification costs ₦1,000 for 30 days.</p>
      <a href={link} target="_blank" rel="noreferrer" className={primary}>Continue on WhatsApp</a>
    </> : !token ? <form onSubmit={start} className="space-y-4">
      <label className="block">Date of birth · Ages 14 and up
        <input required type="date" name="birth" className="mt-2 block w-full rounded-xl border border-gray-300 p-3"/>
      </label>
      <label className="flex items-start gap-3 text-xs leading-5"><input type="checkbox" name="agree" required className="mt-1"/>
        I agree to send three photos, including the background, to a verification service for age and blink checks. Textmob keeps submitted photos until an authorized reviewer deletes them.
      </label>
      <button className={primary} disabled={busy}>{busy?'Starting…':'Continue to camera'}</button>
    </form> : frames.length ? <>
      <div className="grid grid-cols-3 gap-2">{frames.map(({url},i)=><img key={url} src={url} alt={prompts[i]} className="w-full rounded-lg"/>)}</div>
      <p>Check that your eyes are open, closed, then open again.</p>
      <button className={primary} disabled={busy} onClick={()=>run(send)}>{busy?'Checking…':'Submit photos'}</button>
      <button className="w-full font-semibold text-brand-700" disabled={busy} onClick={()=>setFrames([])}>Retake photos</button>
    </> : <>
      <p>Face the light. Close your eyes for one second when prompted, then reopen them.</p>
      <video className="max-h-72 w-full rounded-xl bg-black object-contain" ref={video} autoPlay muted playsInline/>
      <button aria-live="polite" className={primary} disabled={!ready || busy} onClick={()=>run(capture)}>{cue || 'Start blink check'}</button>
    </>}
  </section>;
}
