import { useEffect, useMemo, useRef, useState } from "react";
import { createRecorder, createSpeaker } from "../domain/uni-voice.mjs";
import { speechText } from "../domain/uni-markdown.mjs";
import { blobToBase64, invokeUni } from "../infrastructure/uni-client";

export type VoicePhase="idle"|"requesting"|"recording"|"finalizing"|"transcribing";
export type VoiceCapture={phase:VoicePhase;level:number;elapsedMs:number;canRetry:boolean};
export type VoiceSpeech={state:"idle"|"speaking"|"paused";speakingId:string|null};

/** Voz do Uni: grava no aparelho, transcreve no servidor e devolve o texto para edição. */
export function useUniVoice({organizationId,onTranscript,onError}:{organizationId:string;onTranscript:(text:string)=>void;onError:(message:string)=>void}){
 const [capture,setCapture]=useState<VoiceCapture>({phase:"idle",level:0,elapsedMs:0,canRetry:false});
 const [speech,setSpeech]=useState<VoiceSpeech>({state:"idle",speakingId:null});
 const [wordPulse,setWordPulse]=useState(0);
 const latest=useRef({organizationId,onTranscript,onError});latest.current={organizationId,onTranscript,onError};

 const {recorder,speaker}=useMemo(()=>{
  const browser:any=typeof window!=="undefined"?window:undefined;
  const media=browser?.navigator.mediaDevices;
  const timers={setTimeout:(fn:()=>void,ms:number)=>window.setTimeout(fn,ms),clearTimeout:(id:number)=>window.clearTimeout(id)};
  return {
   recorder:createRecorder({
    env:{
     ...timers,
     getUserMedia:media?.getUserMedia?(constraints:MediaStreamConstraints)=>media.getUserMedia(constraints):undefined,
     MediaRecorder:browser?.MediaRecorder,AudioContext:browser?.AudioContext||browser?.webkitAudioContext,
     AbortController,Blob,now:()=>performance.now(),
     setInterval:(fn:()=>void,ms:number)=>window.setInterval(fn,ms),clearInterval:(id:number)=>window.clearInterval(id),
    },
    transcribe:async(blob:Blob,signal:AbortSignal)=>(await invokeUni({action:"uni_transcribe",organization_id:latest.current.organizationId,mime:blob.type,audio:await blobToBase64(blob)},signal)).text,
    onChange:setCapture,
    onText:(text:string)=>latest.current.onTranscript(text),
    onError:(message:string)=>latest.current.onError(message),
   }),
   speaker:createSpeaker({
    env:{...timers,speechSynthesis:browser?.speechSynthesis,Utterance:browser?.SpeechSynthesisUtterance},
    onChange:setSpeech,onWord:()=>setWordPulse(n=>n+1),
    onError:(message:string)=>latest.current.onError(message),
   }),
  };
 },[]);
 // Fechar o Uni, trocar de tela ou de empresa solta o microfone e cala a leitura.
 useEffect(()=>()=>{recorder.cancel();speaker.stop();},[recorder,speaker]);
 const actions=useMemo(()=>({
  start:()=>{speaker.stop();void recorder.start();},
  finish:()=>recorder.finish(),
  cancel:()=>recorder.cancel(),
  retry:()=>recorder.retry(),
  speak:(markdown:string,options?:{id?:string;rate?:number;voiceURI?:string})=>{void speaker.speak(speechText(markdown),options);},
  pause:()=>speaker.pause(),resume:()=>speaker.resume(),stopSpeech:()=>speaker.stop(),
  reset:()=>{recorder.cancel();speaker.stop();},
 }),[recorder,speaker]);
 return {...capture,speech,wordPulse,...actions};
}
