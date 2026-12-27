import {useEffect,useRef,useState} from "react";

type Status="connecting"|"registered"|"error"|"offline";
type Presence={status:Status;busy:boolean};
type Peer=Presence&{id:string;at:number};
type Message={type:"hello"}|{type:"state";id:string;status:Status;busy:boolean}|{type:"transfer";to:string;from:string;request:string;expires:number}|{type:"result";to:string;request:string;allowed:boolean};

export function usePbxTabPresence(scope:string|null,endpoint:string|undefined,local:Presence,owns:()=>boolean,onRelease:()=>boolean){
 const id=useRef<string>("");
 const channelRef=useRef<BroadcastChannel|null>(null);
 const localRef=useRef(local);localRef.current=local;
 const ownerRef=useRef(owns);ownerRef.current=owns;
 const releaseRef=useRef(onRelease);releaseRef.current=onRelease;
 const pending=useRef<{request:string;resolve:(allowed:boolean)=>void;timer:ReturnType<typeof setTimeout>}|null>(null);
 const [peer,setPeer]=useState<(Peer&{key:string})|null>(null);
 const key=scope&&endpoint?scope+":presence:"+endpoint:null;
 useEffect(()=>{
  setPeer(null);
  if(!key||!endpoint||typeof BroadcastChannel==="undefined"||!navigator.locks)return;
  id.current ||= crypto.randomUUID();
  const channel=new BroadcastChannel(key);channelRef.current=channel;
  let closed=false;
  const send=(message:Message)=>{if(!closed)channel.postMessage(message);};
  const publish=()=>{
   if(ownerRef.current())send({type:"state",id:id.current,status:localRef.current.status,busy:localRef.current.busy});
  };
  const validate=async()=>{
   try{
    const locks=await navigator.locks.query();
    if(!closed&&!locks.held?.some(lock=>lock.name==="union-pbx:sip:"+endpoint)){
     setPeer(null);
    }
   }catch{/* Broadcast TTL is the fallback. */}
   if(!closed)setPeer(current=>current&&Date.now()-current.at>90000?null:current);
  };
  channel.onmessage=event=>{
   const m=event.data as Partial<Message>;
   if(!m||typeof m!=="object")return;
   if(m.type==="hello"){publish();return;}
   if(m.type==="state"&&typeof m.id==="string"&&m.id!==id.current&&typeof m.busy==="boolean"&&["registered","connecting","error","offline"].includes(String(m.status))){
    if(ownerRef.current())return;
    setPeer(m.status==="offline"?null:{key,id:m.id,status:m.status as Status,busy:m.busy,at:Date.now()});
    return;
   }
   if(m.type==="transfer"&&m.to===id.current&&typeof m.from==="string"&&typeof m.request==="string"&&typeof m.expires==="number"&&m.expires>=Date.now()&&m.expires<=Date.now()+5000&&ownerRef.current()){
    const allowed=releaseRef.current();
    send({type:"result",to:m.from,request:m.request,allowed});
    if(allowed)send({type:"state",id:id.current,status:"offline",busy:false});
    return;
   }
   if(m.type==="result"&&m.to===id.current&&pending.current&&m.request===pending.current.request){
    const p=pending.current;pending.current=null;clearTimeout(p.timer);p.resolve(m.allowed===true);
   }
  };
  const refresh=()=>{send({type:"hello"});void validate();};
  refresh();publish();
  const timer=setInterval(()=>{publish();void validate();},2500);
  window.addEventListener("focus",refresh);
  document.addEventListener("visibilitychange",refresh);
  return()=>{
   if(ownerRef.current())send({type:"state",id:id.current,status:"offline",busy:false});
   closed=true;clearInterval(timer);window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);
   channel.close();if(channelRef.current===channel)channelRef.current=null;
   if(pending.current){clearTimeout(pending.current.timer);pending.current.resolve(false);pending.current=null;}
  };
 },[key,endpoint]);
 useEffect(()=>{
  if(channelRef.current&&ownerRef.current())channelRef.current.postMessage({type:"state",id:id.current,status:local.status,busy:local.busy} satisfies Message);
 },[key,local.status,local.busy]);
 const remote=peer&&peer.key===key&&!owns()&&peer.status!=="offline"?peer:null;
 const requestTransfer=()=>{
  const channel=channelRef.current;
  if(!remote||remote.busy||remote.status!=="registered"||!channel||pending.current)return Promise.resolve(false);
  return new Promise<boolean>(resolve=>{
   const request=crypto.randomUUID();
   pending.current={request,resolve,timer:setTimeout(()=>{pending.current=null;resolve(false);},5000)};
   channel.postMessage({type:"transfer",to:remote.id,from:id.current,request,expires:Date.now()+5000} satisfies Message);
  });
 };
 return {remote,requestTransfer};
}
