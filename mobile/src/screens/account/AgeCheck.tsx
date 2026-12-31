import React, {useEffect, useRef, useState} from 'react';
import {AppState, Image, Linking, Pressable, ScrollView, TextInput, View} from 'react-native';
import {CameraView, useCameraPermissions} from 'expo-camera';
import {File} from 'expo-file-system';
import {Text} from '../../components/Text';
import {sessionToken} from '../../api/client';

const cues = ['Keep your eyes open','Close your eyes for one second','Open your eyes again'];
const base = 'https://asilfcismail.onrender.com/api/age/';
function discard(uris:string[]) {
  for (const uri of uris) {
    try { new File(uri).delete(); } catch { /* Already evicted from cache. */ }
  }
}

export default function AgeCheck({onClose}:{onClose:()=>void}) {
  const camera = useRef<CameraView>(null);
  const files = useRef<string[]>([]);
  const request = useRef(new AbortController());
  const [,ask] = useCameraPermissions();
  const [birth,setBirth] = useState('');
  const [agree,setAgree] = useState(false);
  const [token,setToken] = useState('');
  const [ready,setReady] = useState(false);
  const [cue,setCue] = useState('');
  const [review,setReview] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [link,setLink] = useState('');

  useEffect(()=>{
    const controller = new AbortController();
    request.current = controller;
    const listener = AppState.addEventListener('change',state=>{
      if (state === 'background' && camera.current) onClose();
    });
    return ()=>{listener.remove();controller.abort();discard(files.current.splice(0));};
  },[onClose]);

  async function run(fn:(signal:AbortSignal)=>Promise<void>) {
    const signal = request.current.signal;
    setBusy(true);
    setError('');
    try { await fn(signal); }
    catch (e) {
      if (signal.aborted) return;
      discard(files.current.splice(0));
      setReview(false); setToken(''); setReady(false); setCue('');
      setError(e instanceof Error ? e.message : 'Please try again.');
    } finally { if (!signal.aborted) setBusy(false); }
  }
  async function post(route:string,headers:Record<string,string>,body?:string|FormData) {
    const res = await fetch(base+route,{method:'POST',headers,body,signal:request.current.signal});
    const data = await res.json().catch(()=>null);
    if (!res.ok || !data || data.verified === false) throw Error(data?.error || 'Check unavailable. Please try again.');
    return data;
  }
  async function start(signal:AbortSignal) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) throw Error('Enter your birth date as YYYY-MM-DD.');
    if (!(await ask()).granted) throw Error('Allow camera access in Settings to continue.');
    if (signal.aborted) return;
    const {ticket} = await post('ticket',{Authorization:'Bearer '+await sessionToken()});
    if (!ticket) throw Error('Please sign in again.');
    const result = await post('start',{'Content-Type':'application/json'},JSON.stringify({ticket,review:'until-deleted',birth,consent:agree}));
    if (!result.token) throw Error('Please start again.');
    setToken(result.token);
  }
  async function capture(signal:AbortSignal) {
    for (const [i,label] of cues.entries()) {
      setCue(label);
      await new Promise(resolve=>setTimeout(resolve,[1600,650,1700][i]));
      if (signal.aborted) return;
      const photo = await camera.current?.takePictureAsync({quality:0.65});
      if (!photo?.uri) throw Error('Camera paused. Please try again.');
      if (signal.aborted) return discard([photo.uri]);
      files.current.push(photo.uri);
    }
    setCue(''); setReview(true); setReady(false);
  }
  async function send() {
    const body = new FormData();
    files.current.forEach(uri=>body.append('frame',{uri,type:'image/jpeg',name:'photo.jpg'} as any));
    const result = await post('check',{'X-Age-Token':token,'X-Age-Result':'json'},body);
    if (result.verified !== true || !result.link?.startsWith('https://wa.me/')) throw Error('Please try again.');
    discard(files.current.splice(0));
    setLink(result.link);
  }
  const button = (label:string,action:()=>void,disabled=false) =>
    <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={action}
      style={{backgroundColor:'#2B3EE8',opacity:disabled || busy ? .55 : 1,padding:15,borderRadius:14}}>
      <Text style={{color:'white',fontWeight:'700',textAlign:'center'}}>{busy ? cue || 'Checking…' : label}</Text>
    </Pressable>;
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:18}}>
    <View style={{backgroundColor:'white',borderRadius:20,padding:18,gap:16}}>
      <Text style={{color:'#2B3EE8',fontWeight:'700'}}>VERIFICATION   ·   {link ? 3 : token ? 2 : 1} / 3</Text>
      <Text style={{fontSize:22,fontWeight:'800',color:'#101828'}}>{link?'Age confirmed':review?'Review your photos':token?'Follow the prompts':'Confirm your age'}</Text>
      {error ? <Text accessibilityRole="alert" style={{color:'#b42318'}}>{error}</Text> : null}
      {link ? <>
        <Text style={{color:'#344054'}}>Continue within 24 hours. Verification costs ₦1,000 for 30 days.</Text>
        {button('Continue on WhatsApp',()=>Linking.openURL(link).catch(()=>setError('Could not open WhatsApp.')))}
      </> : !token ? <>
        <Text style={{color:'#344054'}}>Date of birth · Ages 14 and up</Text>
        <TextInput accessibilityLabel="Date of birth" placeholder="YYYY-MM-DD" placeholderTextColor="#667085" value={birth} editable={!busy}
          keyboardType="number-pad" maxLength={10} onChangeText={v=>setBirth(v.replace(/\D/g,'').slice(0,8).replace(/^(\d{4})(\d)/,'$1-$2').replace(/^(\d{4}-\d{2})(\d)/,'$1-$2'))}
          style={{color:'#101828',padding:14,borderWidth:1,borderColor:'#cbd5e1',borderRadius:12}}/>
        <Pressable disabled={busy} accessibilityRole="checkbox" accessibilityState={{checked:agree}} onPress={()=>setAgree(!agree)}>
          <Text style={{lineHeight:21,color:'#344054'}}>{agree?'☑':'☐'} I agree to send three photos, including the background, to a verification service for age and blink checks. Textmob keeps submitted photos until an authorized reviewer deletes them.</Text>
        </Pressable>
        {button('Continue to camera',()=>run(start),!agree || birth.length!==10)}
      </> : review ? <>
        <View style={{flexDirection:'row',gap:6}}>{files.current.map(uri=><Image key={uri} source={{uri}} resizeMode="contain" style={{flex:1,height:145,backgroundColor:'#101828'}}/>)}</View>
        <Text style={{color:'#344054'}}>Check for open, closed, then open eyes.</Text>
        {button('Submit photos',()=>run(send))}
        <Pressable disabled={busy} onPress={()=>{discard(files.current.splice(0));setReview(false);}}><Text style={{color:'#2B3EE8'}}>Retake photos</Text></Pressable>
      </> : <>
        <CameraView ref={camera} facing="front" pictureSize="1280x720" style={{height:300}} onCameraReady={()=>setReady(true)}
          onMountError={()=>{setToken('');setError('Camera unavailable. Please try again.');}}/>
        <Text style={{color:'#344054'}}>Face the light. Close your eyes for one second when prompted, then reopen them.</Text>
        {button('Start blink check',()=>run(capture),!ready)}
      </>}
      <Pressable onPress={onClose}><Text style={{textAlign:'center',color:'#475467'}}>Back to verification</Text></Pressable>
    </View>
  </ScrollView>;
}
