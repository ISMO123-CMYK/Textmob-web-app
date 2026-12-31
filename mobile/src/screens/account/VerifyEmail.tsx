import React, {useState,useEffect} from 'react';
import {View, TextInput, Pressable} from 'react-native';
import {Text} from '../../components/Text';
import {apiFetch,apiPost} from '../../api/client';

type MailStatus={verified:boolean; email:string; sent?:boolean};
export default function VerifyEmail({onVerified,edit}:{onVerified?:()=>void;edit?:()=>void}) {
  const [account,setAccount]=useState<MailStatus|null>(null);
  const [code,setCode]=useState('');
  const [wait,setWait]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!wait)return;
    const timer=setTimeout(()=>setWait(wait-1),1000);
    return ()=>clearTimeout(timer);
  },[wait]);
  async function request(action='') {
    if (busy) return;
    setBusy(true);setError('');
    try {
      const url='/api/account/email'+action;
      const res=action?await apiPost<MailStatus>(url,action==='/confirm'?{code}:{}):await apiFetch<MailStatus>(url,{cache:'no-store'});
      if (!res.ok || !res.data || typeof res.data.verified!=='boolean') throw Error(res.error || 'Could not check your email. Try again.');
      setAccount(res.data);
      if (res.data.verified) onVerified?.();
      if (res.data.sent) {setCode('');setWait(60);}
    } catch(e) {setError(e instanceof Error?e.message:'Try again.');}
    finally {setBusy(false);}
  }
  useEffect(()=>{void request();},[]);
  const button=(label:string,action:string,disabled=false)=>
    <Pressable accessibilityRole="button" disabled={busy||disabled} onPress={()=>request(action)}
      style={{borderRadius:12,padding:13,backgroundColor:'#2b3ee8',opacity:(busy||disabled) ? 0.5 : 1}}>
      <Text style={{color:'white',textAlign:'center',fontWeight:'700'}}>{label}</Text>
    </Pressable>;
  if (account?.verified) return <Text style={{color:'#07805c',fontWeight:'700'}}>Email verified</Text>;
  return <View style={{padding:16,gap:14,borderRadius:18,backgroundColor:'white',borderWidth:1,borderColor:'#e4e9f2'}}>
    <Text style={{fontWeight:'800',fontSize:18,color:'#101828'}}>Verify your email</Text>
    {!!error && <Text accessibilityRole="alert" style={{color:'#b42318'}}>{error}</Text>}
    {!account ? button(busy?'Checking…':'Retry','') :
      !account.email ? <Text style={{color:'#344054'}}>Save a login email in your profile first.</Text> :
      account.sent ? <>
        <Text style={{color:'#344054'}}>Enter the six-digit code sent to {account.email}. It expires in 15 minutes.</Text>
        <TextInput accessibilityLabel="Email verification code" keyboardType="number-pad" autoComplete="one-time-code" value={code} maxLength={6}
          onChangeText={s=>setCode(s.replace(/\D/g,''))} placeholder="000000" placeholderTextColor="#9ba4b0"
          style={{fontSize:24,letterSpacing:6,textAlign:'center',borderRadius:12,borderWidth:1,borderColor:'#cbd5e1',color:'#101828',padding:12}}/>
        {button('Verify email','/confirm',code.length!==6)}
        <Pressable disabled={busy||wait>0} onPress={()=>request('/send')}><Text style={{textAlign:'center',color:wait?'#667085':'#2b3ee8'}}>{wait?'Resend in '+wait+'s':'Resend code'}</Text></Pressable>
      </> : <>
        <Text style={{color:'#344054'}}>We’ll send a six-digit code to {account.email}.</Text>
        {button(busy?'Sending…':'Send code','/send')}
      </>}
    {edit && <Pressable onPress={edit}><Text style={{fontWeight:'700',color:'#2b3ee8'}}>Edit login email</Text></Pressable>}
  </View>;
}
