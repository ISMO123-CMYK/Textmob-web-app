import {useEffect, useState} from 'react';
import {apiFetch} from '../config/api';

export default function VerifyEmail({onVerified, edit}) {
  const [account,setAccount] = useState(null);
  const [code,setCode] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [wait,setWait] = useState(0);
  useEffect(()=>{
    if (!wait) return;
    const timer=setTimeout(()=>setWait(wait-1),1000);
    return ()=>clearTimeout(timer);
  },[wait]);

  async function request(action='') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response=await apiFetch('/api/account/email'+action,action ? {
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(action==='/confirm'?{code}:{})
      } : {cache:'no-store'});
      const data=await response.json();
      if (!response.ok || typeof data?.verified !== 'boolean') throw Error(data?.error || 'Could not check your email. Try again.');
      setAccount(data);
      if (data.verified) onVerified?.();
      if (data.sent) {setCode('');setWait(60);}
    } catch(e) { setError(e.message); }
    finally {setBusy(false);}
  }
  useEffect(()=>{request();},[]);
  const button='rounded-xl bg-brand-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50';
  if (account?.verified) return <p className="text-sm font-semibold text-emerald-700">Email verified</p>;
  return <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700">
    <h3 className="font-bold text-gray-900">Verify your email</h3>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!account ? <button type="button" className={button} disabled={busy} onClick={()=>request()}>{busy?'Checking…':'Retry'}</button> :
      !account.email ? <p>Save a login email in your profile first.</p> :
      account.sent ? <>
        <p>Enter the six-digit code sent to {account.email}. It expires in 15 minutes.</p>
        <input aria-label="Email verification code" inputMode="numeric" autoComplete="one-time-code" value={code} maxLength={6}
          onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="000000"
          className="block w-full rounded-xl border border-gray-200 p-3 text-center text-2xl font-bold tracking-[0.3em]"/>
        <div className="flex items-center gap-4">
          <button type="button" className={button} disabled={busy||code.length!==6} onClick={()=>request('/confirm')}>Verify email</button>
          <button type="button" className="text-xs font-semibold text-brand-700 disabled:text-gray-400" disabled={busy||wait>0} onClick={()=>request('/send')}>{wait ? 'Resend in '+wait+'s':'Resend code'}</button>
        </div>
      </> : <>
        <p>We’ll send a six-digit code to {account.email}.</p>
        <button type="button" disabled={busy} className={button} onClick={()=>request('/send')}>{busy?'Sending…':'Send code'}</button>
      </>}
    {edit && <button type="button" className="block text-xs font-bold text-brand-700" onClick={edit}>Edit login email</button>}
  </div>;
}
