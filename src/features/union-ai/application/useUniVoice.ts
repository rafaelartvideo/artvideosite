import { useEffect, useMemo, useRef, useState } from "react";
import { createAiSpeaker, createRecorder, createSpeaker } from "../domain/uni-voice.mjs";
import { speechText } from "../domain/uni-markdown.mjs";
import { blobToBase64, invokeUni } from "../infrastructure/uni-client";

export type VoicePhase="idle"|"requesting"|"recording"|"finalizing"|"transcribing";
export type VoiceCapture={phase:VoicePhase;level:number;elapsedMs:number;canRetry:boolean};
export type VoiceSpeech={state:"idle"|"loading"|"speaking"|"paused";speakingId:string|null};
// "device" força a voz do aparelho; vazio usa a voz de IA quando contratada.
export const DEVICE_VOICE="device";

/** Voz do Uni: ditado (grava e transcreve) e leitura das respostas, com voz de IA ou do aparelho.
 * Falha de leitura sai por `onSpeechError`: não derruba o assistente nem o chat. */
export function useUniVoice({organizationId,aiVoice=false,onTranscript,onError,onSpeechError}:{organizationId:string;aiVoice?:boolean;onTranscript:(text:string)=>void;onError:(message:string)=>void;onSpeechError:(message:string)=>void}){
 const [capture,setCapture]=useState<VoiceCapture>({phase:"idle",level:0,elapsedMs:0,canRetry:false});
 const [speech,setSpeech]=useState<VoiceSpeech>({state:"idle",speakingId:null});
 const [wordPulse,setWordPulse]=useState(0);
 const latest=useRef({organizationId,aiVoice,onTranscript,onError,onSpeechError});latest.current={organizationId,aiVoice,onTranscript,onError,onSpeechError};

 const {recorder,speaker,aiSpeaker}=useMemo(()=>{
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
    onError:(message:string)=>latest.current.onSpeechError(message),
   }),
   aiSpeaker:createAiSpeaker({
    env:{
     Audio:browser?.Audio,AudioContext:browser?.AudioContext||browser?.webkitAudioContext,AbortController,Blob,atob:(value:string)=>window.atob(value),
     createObjectURL:(blob:Blob)=>URL.createObjectURL(blob),revokeObjectURL:(url:string)=>URL.revokeObjectURL(url),
     setInterval:(fn:()=>void,ms:number)=>window.setInterval(fn,ms),clearInterval:(id:number)=>window.clearInterval(id),
    },
    synthesize:(text:string,signal:AbortSignal)=>invokeUni({action:"uni_speak",organization_id:latest.current.organizationId,text},signal),
    onChange:setSpeech,onWord:()=>setWordPulse(n=>n+1),
    onError:(message:string)=>latest.current.onSpeechError(message),
    onBlocked:()=>latest.current.onSpeechError("Áudio pronto. Toque em continuar para ouvir."),
   }),
  };
 },[]);
 // Fechar o Uni, trocar de tela ou de empresa solta o microfone e cala a leitura.
 useEffect(()=>()=>{recorder.cancel();speaker.stop();aiSpeaker.dispose();},[recorder,speaker,aiSpeaker]);
 const actions=useMemo(()=>{
  // Só um leitor ativo por vez; parar o outro também avisa o estado "parado".
  let active:{pause:()=>void;resume:()=>void;stop:()=>void}=speaker;
  const stopSpeech=()=>active.stop();
  return {
  start:()=>{stopSpeech();void recorder.start();},
  finish:()=>recorder.finish(),
  cancel:()=>recorder.cancel(),
  retry:()=>recorder.retry(),
  speak:(markdown:string,options?:{id?:string;rate?:number;voiceURI?:string})=>{
   stopSpeech();
   const ai=latest.current.aiVoice&&!options?.voiceURI;
   active=ai?aiSpeaker:speaker;
   void (ai?aiSpeaker:speaker).speak(speechText(markdown),options);
  },
  pause:()=>active.pause(),resume:()=>active.resume(),stopSpeech,
  reset:()=>{recorder.cancel();stopSpeech();},
  };
 },[recorder,speaker,aiSpeaker]);
 return {...capture,speech,wordPulse,...actions};
}
