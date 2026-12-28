import { useEffect, useMemo, useRef, useState } from "react";
import { createVoiceCall, VOICE_IDLE } from "../domain/uni-realtime.mjs";
import { microphoneError } from "../domain/uni-voice.mjs";
import { invokeUni } from "../infrastructure/uni-client";

export type UniCallState={phase:"idle"|"requesting"|"connecting"|"listening"|"thinking"|"consulting"|"speaking"|"reconnecting"|"ended";
 muted:boolean;outputMuted:boolean;interrupted:boolean;elapsed:number;maxSeconds:number;level:number;captions:string[];partial:string;message:string;threadId:string|null};

/** Conversa por voz. Trocar de empresa, de OS ou fechar o Uni encerra a chamada e solta o microfone. */
export function useUniRealtime({organizationId,orderId,params,onToolRound,onEnd}:{
 organizationId:string;orderId?:string;params:()=>Record<string,unknown>;onToolRound:(threadId:string|null)=>void;onEnd:(threadId:string|null)=>void;
}){
 const [state,setState]=useState<UniCallState>(VOICE_IDLE as UniCallState);
 const [wordPulse,setWordPulse]=useState(0);
 const latest=useRef({organizationId,params,onToolRound,onEnd});latest.current={organizationId,params,onToolRound,onEnd};
 const call=useMemo(()=>{
  const browser:any=typeof window!=="undefined"?window:undefined;
  const media=browser?.navigator.mediaDevices;
  // A empresa fica presa à chamada: o desligamento vai para onde ela foi aberta.
  let owner="";
  return createVoiceCall({
   env:{
    getUserMedia:media?.getUserMedia?(constraints:MediaStreamConstraints)=>media.getUserMedia(constraints):undefined,
    RTCPeerConnection:browser?.RTCPeerConnection,AudioContext:browser?.AudioContext||browser?.webkitAudioContext,Audio:browser?.Audio,AbortController,microphoneError,
    now:()=>performance.now(),
    setTimeout:(fn:()=>void,ms:number)=>window.setTimeout(fn,ms),clearTimeout:(id:number)=>window.clearTimeout(id),
    setInterval:(fn:()=>void,ms:number)=>window.setInterval(fn,ms),clearInterval:(id:number)=>window.clearInterval(id),
   },
   start:(sdp:string,signal:AbortSignal)=>{owner=latest.current.organizationId;return invokeUni({action:"uni_voice_start",organization_id:owner,sdp,...latest.current.params()},signal);},
   stop:(sessionId:string)=>invokeUni({action:"uni_voice_stop",organization_id:owner,session_id:sessionId}),
   // Presença: sem ela o servidor desliga a chamada sozinho.
   heartbeat:(sessionId:string)=>invokeUni({action:"uni_voice_heartbeat",organization_id:owner,session_id:sessionId}),
   onChange:setState,onWord:()=>setWordPulse(n=>n+1),
   onToolRound:(threadId:string|null)=>latest.current.onToolRound(threadId),
   onEnd:(_reason:string,threadId:string|null)=>latest.current.onEnd(threadId),
  });
 },[]);
 useEffect(()=>{
  const leave=()=>call.end();
  window.addEventListener("pagehide",leave);
  return ()=>{window.removeEventListener("pagehide",leave);call.reset();};
 },[call,organizationId,orderId]);
 return {state,wordPulse,start:()=>{void call.start();},end:()=>call.end(),reset:()=>call.reset(),
  setMuted:(value:boolean)=>call.setMuted(value),setOutputMuted:(value:boolean)=>call.setOutputMuted(value)};
}
