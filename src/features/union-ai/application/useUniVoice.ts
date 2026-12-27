import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_RECORDING_MS, pickVoice, recordingMime } from "../domain/uni-voice.mjs";
import { speechText } from "../domain/uni-markdown.mjs";
import { blobToBase64, invokeUni } from "../infrastructure/uni-client";

/** Voz: ditado local quando o navegador suporta; senão grava e transcreve no servidor (consome créditos). */
export function useUniVoice({organizationId,onTranscript,onError}:{organizationId:string;onTranscript:(text:string)=>void;onError:(message:string)=>void}){
 const [listening,setListening]=useState(false),[transcribing,setTranscribing]=useState(false),[speaking,setSpeaking]=useState(false),[wordPulse,setWordPulse]=useState(0);
 const epoch=useRef(0),session=useRef(0),stopCapture=useRef<((keep:boolean)=>void)|null>(null);
 const callbacks=useRef({onTranscript,onError});callbacks.current={onTranscript,onError};

 const stopSpeech=useCallback(()=>{epoch.current++;if(typeof speechSynthesis!=="undefined")speechSynthesis.cancel();setSpeaking(false);},[]);
 const speak=useCallback((markdown:string)=>{
  if(typeof speechSynthesis==="undefined"){callbacks.current.onError("Leitura em voz alta indisponível neste navegador.");return;}
  stopSpeech();
  const voice=pickVoice(speechSynthesis.getVoices());
  if(!voice){callbacks.current.onError("Não há voz em português disponível neste dispositivo.");return;}
  const id=++epoch.current,utterance=new SpeechSynthesisUtterance(speechText(markdown));
  utterance.voice=voice;utterance.lang="pt-BR";
  utterance.onboundary=()=>{if(id===epoch.current)setWordPulse(n=>n+1);};
  utterance.onend=utterance.onerror=()=>{if(id===epoch.current){setSpeaking(false);setWordPulse(0);}};
  setSpeaking(true);speechSynthesis.speak(utterance);
 },[stopSpeech]);

 // Descarta gravação, transcrição e fala ao trocar de empresa, OS ou fechar o painel.
 const reset=useCallback(()=>{session.current++;stopCapture.current?.(false);stopCapture.current=null;setListening(false);setTranscribing(false);stopSpeech();},[stopSpeech]);
 useEffect(()=>()=>{session.current++;epoch.current++;stopCapture.current?.(false);if(typeof speechSynthesis!=="undefined")speechSynthesis.cancel();},[]);

 const record=async(id:number)=>{
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined"){callbacks.current.onError("Gravação de voz indisponível neste navegador.");return;}
  let stream:MediaStream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:true});}
  catch{callbacks.current.onError("Microfone bloqueado. Libere a permissão no navegador para falar com o Uni.");return;}
  const release=()=>stream.getTracks().forEach(track=>track.stop());
  if(id!==session.current){release();return;}
  const mime=recordingMime(type=>MediaRecorder.isTypeSupported(type));
  const recorder=new MediaRecorder(stream,{...(mime?{mimeType:mime}:{}),audioBitsPerSecond:32_000});
  const chunks:Blob[]=[];let keep=true;
  const timer=window.setTimeout(()=>stopCapture.current?.(true),MAX_RECORDING_MS);
  recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
  recorder.onstop=async()=>{
   window.clearTimeout(timer);release();setListening(false);
   if(!keep||id!==session.current||!chunks.length)return;
   const type=recorder.mimeType||mime||"audio/webm";
   setTranscribing(true);
   try{
    const data=await invokeUni({action:"uni_transcribe",organization_id:organizationId,mime:type,audio:await blobToBase64(new Blob(chunks,{type}))});
    if(id===session.current)callbacks.current.onTranscript(data.text);
   }catch(e){if(id===session.current)callbacks.current.onError(e instanceof Error?e.message:"Falha na transcrição.");}
   finally{if(id===session.current)setTranscribing(false);}
  };
  stopCapture.current=value=>{keep=value;stopCapture.current=null;if(recorder.state!=="inactive")recorder.stop();};
  recorder.start();setListening(true);
 };

 const toggle=async()=>{
  if(listening){stopCapture.current?.(true);return;}
  stopSpeech();
  const id=++session.current;
  const Recognition=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
  const local=Recognition?new Recognition():null;
  if(local&&"processLocally" in local){
   let fallback=false;
   local.processLocally=true;local.lang="pt-BR";local.interimResults=false;local.continuous=false;
   local.onresult=(event:any)=>{if(id===session.current)callbacks.current.onTranscript(Array.from(event.results as any[]).map((r:any)=>r[0]?.transcript||"").join(" "));};
   // Idioma local ausente: grava e transcreve no servidor.
   local.onerror=(event:any)=>{fallback=event?.error==="language-not-supported"||event?.error==="service-not-allowed";if(!fallback&&event?.error!=="aborted")callbacks.current.onError("Não foi possível ouvir. Confira o microfone.");};
   local.onend=()=>{if(id!==session.current)return;setListening(false);stopCapture.current=null;if(fallback)void record(id);};
   stopCapture.current=keep=>{stopCapture.current=null;if(keep)local.stop();else local.abort();};
   try{local.start();setListening(true);return;}catch{stopCapture.current=null;}
  }
  await record(id);
 };
 return {listening,transcribing,speaking,wordPulse,speak,stopSpeech,toggle,reset};
}
