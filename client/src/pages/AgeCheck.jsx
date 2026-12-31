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
  const [submitted, setSubmitted] = useState(false);
  const [cue, setCue] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    return () => request.abort();
  }, []);
  useEffect(() => {
    if (!token) return;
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
  }, [token]);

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
    catch (e) { setToken(''); setError(e.message); }
    finally { setBusy(false); setCue(''); }
  }
  function start(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      const {ticket} = await post('ticket');
      if (!ticket) throw Error('Please sign in again.');
      const result = await post('start',JSON.stringify({ticket,review:'until-deleted',birth:form.get('birth')}),{'Content-Type':'application/json'});
      if (!result.token || !result.manualReview) throw Error('Please start again.');
      setToken(result.token);
    });
  }
  async function capture() {
    const player = video.current;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,1280/Math.max(player.videoWidth,player.videoHeight));
    canvas.width = player.videoWidth*scale;
    canvas.height = player.videoHeight*scale;
    const body = new FormData();
    for (const [i,prompt] of prompts.entries()) {
      setCue(prompt);
      await new Promise(resolve => setTimeout(resolve,[1600,750,1700][i]));
      if (controller.current.signal.aborted || !player.srcObject || player.paused || document.hidden) throw Error('Camera paused. Please try again.');
      canvas.getContext('2d').drawImage(player,0,0,canvas.width,canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.84));
      if (!blob) throw Error('Please retake the photos.');
      body.append('frame',blob,'photo.jpg');
    }
    stop(player.srcObject);
    setCue('Sending photos…');
    const result = await post('check',body,{'X-Age-Token':token,'X-Age-Result':'manual'});
    if (result.status !== 'pending') throw Error('Could not confirm submission.');
    setToken('');
    setSubmitted(true);
  }
  const step = submitted ? 3 : token ? 2 : 1;
  return <section className="mx-auto max-w-lg space-y-4 rounded-2xl border border-gray-200 bg-white p-5 text-sm text-gray-700 shadow-sm">
    <div className="flex justify-between text-xs font-semibold text-brand-700">
      <span>Verification · {step} of 3</span><button type="button" onClick={onClose}>Back to account</button>
    </div>
    <div className="flex gap-1">{[1,2,3].map(i=><div key={i} className={'h-1 grow rounded '+(i<=step?'bg-brand-600':'bg-gray-100')}/>)}</div>
    <h2 className="text-xl font-bold text-gray-900">{submitted?'Photos under review':token?'Center your face':'Confirm your age'}</h2>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {submitted ? <>
      <p role="status">A reviewer will check your photos. We’ll notify you when you’re eligible to pay.</p>
    </> : !token ? <form onSubmit={start} className="space-y-4">
      <label className="block">Date of birth · Ages 14 and up
        <input required type="date" name="birth" className="mt-2 block w-full rounded-xl border border-gray-300 p-3"/>
      </label>
      <button className={primary} disabled={busy}>{busy?'Starting…':'Continue to camera'}</button>
    </form> : <>
      <div className="mx-auto rounded-3xl bg-slate-900" style={{position:'relative',overflow:'hidden',containerType:'size',height:'min(42vh,350px)'}}>
        <video ref={video} autoPlay muted playsInline style={{display:'block',width:'100%',height:'100%',objectFit:'contain',transform:'scaleX(-1)'}}/>
        <div aria-hidden="true" style={{position:'absolute',inset:0,margin:'auto',width:'min(72cqw,84cqh)',height:'min(72cqw,84cqh)',borderRadius:'50%',border:'4px solid '+(busy?'#37e9b9':'white'),boxShadow:'0 0 0 600px rgba(5,16,35,.55)'}}/>
      </div>
      <div className="mx-auto flex max-w-48 gap-2" aria-hidden="true">{prompts.map((item,i)=><span key={item} className="h-1 flex-1 rounded-full" style={{background:cue==='Sending photos…'||i<=prompts.indexOf(cue)?'#00ad87':'#dce6ef'}}/>)}</div>
      <p role="status" className="text-center text-lg font-bold text-gray-900">{cue || (ready?'Look straight ahead':'Opening camera…')}</p>
      <button className={primary} disabled={!ready || busy} onClick={()=>run(capture)}>{busy?'Please hold still':'Start scan and submit'}</button>
    </>}
  </section>;
}
