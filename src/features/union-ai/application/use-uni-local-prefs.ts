import { useEffect, useState } from "react";
import { normalizeLocalPrefs } from "../domain/uni-chat-view.mjs";

export type UniLocalPrefs={historyOpen:boolean;hideMascot:boolean;calm:boolean;rate:number;voiceURI:string;voiceHistory:boolean;voiceTranscript:boolean};

/** Preferências de tela e de voz deste aparelho, separadas por usuário. Nada vai ao servidor. */
export function useUniLocalPrefs(userId:string|undefined){
 const key="uni:prefs:"+(userId||"anonimo");
 const read=():UniLocalPrefs=>{
  try{return normalizeLocalPrefs(JSON.parse(window.localStorage.getItem(key)||"null"));}
  catch{return normalizeLocalPrefs(null);}
 };
 const [prefs,setPrefs]=useState<UniLocalPrefs>(read);
 useEffect(()=>{setPrefs(read());},[key]);
 const save=(patch:Partial<UniLocalPrefs>)=>setPrefs(old=>{
  const next=normalizeLocalPrefs({...old,...patch}) as UniLocalPrefs;
  try{window.localStorage.setItem(key,JSON.stringify(next));}catch{/* Sem armazenamento: vale só nesta sessão. */}
  return next;
 });
 return [prefs,save] as const;
}
