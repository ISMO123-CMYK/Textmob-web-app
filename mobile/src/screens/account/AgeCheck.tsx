import React, {useEffect, useRef, useState} from 'react';
import {AppState, Pressable, ScrollView, TextInput, View} from 'react-native';
import {CameraView, useCameraPermissions} from 'expo-camera';
import Svg, {Path, Circle} from 'react-native-svg';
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
  const [token,setToken] = useState('');
  const [ready,setReady] = useState(false);
  const [cue,setCue] = useState('');
  const [submitted,setSubmitted] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');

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
      setToken(''); setReady(false); setCue('');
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
    const result = await post('start',{'Content-Type':'application/json'},JSON.stringify({ticket,review:'until-deleted',birth}));
    if (!result.token || !result.manualReview) throw Error('Please start again.');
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
    setCue('Sending photos…');
    setReady(false);
    const body = new FormData();
    files.current.forEach(uri=>body.append('frame',{uri,type:'image/jpeg',name:'photo.jpg'} as any));
    const result = await post('check',{'X-Age-Token':token,'X-Age-Result':'manual'},body);
    if (result.status !== 'pending') throw Error('Please try again.');
    discard(files.current.splice(0));
    setToken(''); setSubmitted(true);
  }
  const button = (label:string,action:()=>void,disabled=false) =>
    <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={action}
      style={{backgroundColor:'#2B3EE8',opacity:disabled || busy ? .55 : 1,padding:15,borderRadius:14}}>
      <Text style={{color:'white',fontWeight:'700',textAlign:'center'}}>{busy ? cue || 'Checking…' : label}</Text>
    </Pressable>;
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:18}}>
    <View style={{backgroundColor:'white',borderRadius:20,padding:18,gap:16}}>
      <Text style={{color:'#2B3EE8',fontWeight:'700'}}>VERIFICATION   ·   {submitted ? 3 : token ? 2 : 1} / 3</Text>
      <Text style={{fontSize:22,fontWeight:'800',color:'#101828'}}>{submitted?'Photos under review':token?'Center your face':'Confirm your age'}</Text>
      {error ? <Text accessibilityRole="alert" style={{color:'#b42318'}}>{error}</Text> : null}
      {submitted ? <>
        <Text style={{color:'#344054'}}>A reviewer will check your photos. We’ll notify you when you’re eligible to pay.</Text>
      </> : !token ? <>
        <Text style={{color:'#344054'}}>Date of birth · Ages 14 and up</Text>
        <TextInput accessibilityLabel="Date of birth" placeholder="YYYY-MM-DD" placeholderTextColor="#667085" value={birth} editable={!busy}
          keyboardType="number-pad" maxLength={10} onChangeText={v=>setBirth(v.replace(/\D/g,'').slice(0,8).replace(/^(\d{4})(\d)/,'$1-$2').replace(/^(\d{4}-\d{2})(\d)/,'$1-$2'))}
          style={{color:'#101828',padding:14,borderWidth:1,borderColor:'#cbd5e1',borderRadius:12}}/>
        {button('Continue to camera',()=>run(start),birth.length!==10)}
      </> : <>
        <View style={{alignSelf:'center',width:'100%',maxWidth:220,aspectRatio:9/16,borderRadius:24,overflow:'hidden',backgroundColor:'#101828'}}>
          <CameraView ref={camera} facing="front" pictureSize="1280x720" style={{width:'100%',height:'100%'}} onCameraReady={()=>setReady(true)}
            onMountError={()=>{setToken('');setError('Camera unavailable. Please try again.');}}/>
          <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 180 320" style={{position:'absolute',top:0,left:0}}>
            <Path fill="#051023" fillOpacity={0.52} fillRule="evenodd" d="M0 0H180V320H0Z M90 82a78 78 0 1 0 0 156a78 78 0 1 0 0 -156Z"/>
            <Circle cx="90" cy="160" r="78" fill="none" stroke={busy?'#37e9b9':'white'} strokeWidth={3}/>
          </Svg>
        </View>
        <Text accessibilityLiveRegion="polite" style={{textAlign:'center',fontSize:18,fontWeight:'700',color:'#101828'}}>{cue || (ready?'Look straight ahead':'Opening camera…')}</Text>
        {button('Start scan and submit',()=>run(capture),!ready)}
      </>}
      <Pressable onPress={onClose}><Text style={{textAlign:'center',color:'#475467'}}>Back to verification</Text></Pressable>
    </View>
  </ScrollView>;
}
