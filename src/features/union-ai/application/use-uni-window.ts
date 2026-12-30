import { useSyncExternalStore } from "react";
import { createUniWindowHost } from "../domain/uni-window.mjs";

/** Uma única janela destacada por aba do CRM, compartilhada por todos os painéis do Uni. */
export const uniWindow=createUniWindowHost({
 origin:typeof window==="undefined"?"":window.location.origin,
 open:(url:string,name:string,features:string)=>window.open(url,name,features),
 focus:()=>window.focus(),
 listen:(handler:(event:MessageEvent)=>void)=>{window.addEventListener("message",handler);return ()=>window.removeEventListener("message",handler);},
 setTimeout:(fn:()=>void,ms:number)=>window.setTimeout(fn,ms),clearTimeout:(id:number)=>window.clearTimeout(id),
 setInterval:(fn:()=>void,ms:number)=>window.setInterval(fn,ms),clearInterval:(id:number)=>window.clearInterval(id),
});

export const useUniWindow=():{open:boolean;organizationId:string|null}=>useSyncExternalStore(uniWindow.subscribe,uniWindow.snapshot,uniWindow.snapshot);
