import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { pbxRequest } from "./pbx-request";

export type RemotePbxAction = "connect" | "disconnect";
export type RemotePbxResult = "connected" | "disconnected" | "busy" | "failed" | "unsupported";
export type RemotePbxCommand = {
  id:string; organization_id:string; extension_id:string; target_user_id:string;
  action:RemotePbxAction; status:"pending"|"claimed"|"completed"|"failed";
  created_at:string; expires_at:string; result:RemotePbxResult|null;
};
const columns="id,organization_id,extension_id,target_user_id,action,status,created_at,expires_at,result";

export function usePbxRemoteCommands(organizationId:string|null|undefined, targetUserId?:string) {
  const scope=organizationId ? organizationId+":"+ (targetUserId||"manager") : "";
  const [snapshot,setSnapshot]=useState<{scope:string;rows:RemotePbxCommand[];ready:boolean}>({scope:"",rows:[],ready:false});
  const refreshRef=useRef<()=>void>(()=>{});
  const refresh=useCallback(()=>refreshRef.current(),[]);
  useEffect(()=>{
    if(!organizationId)return;
    const controller=new AbortController();
    let revision=0;
    const fetchRows=()=>{
      const current=++revision;
      void pbxRequest(signal=>{
        let query=supabase.from("pbx_remote_extension_commands").select(columns)
          .eq("organization_id",organizationId).order("created_at",{ascending:false}).limit(300);
        if(targetUserId)query=query.eq("target_user_id",targetUserId).eq("status","pending").gt("expires_at",new Date().toISOString());
        else query=query.gte("created_at",new Date(Date.now()-3600000).toISOString());
        return query.abortSignal(signal);
      },"Comandos do ramal",{signal:controller.signal}).then(({data,error})=>{
        if(!controller.signal.aborted&&current===revision)
          setSnapshot({scope,rows:error?[]:(data||[]) as RemotePbxCommand[],ready:!error});
      }).catch(()=>{if(!controller.signal.aborted&&current===revision)setSnapshot({scope,rows:[],ready:false});});
    };
    refreshRef.current=fetchRows;
    const channel=supabase.channel("pbx-remote:"+scope+":"+crypto.randomUUID())
      .on("postgres_changes",{event:"*",schema:"public",table:"pbx_remote_extension_commands",
        filter:targetUserId?"target_user_id=eq."+targetUserId:"organization_id=eq."+organizationId},fetchRows)
      .subscribe(status=>{if(status==="SUBSCRIBED")fetchRows();});
    fetchRows();
    const onVisible=()=>{if(document.visibilityState==="visible")fetchRows();};
    document.addEventListener("visibilitychange",onVisible);
    return()=>{controller.abort();refreshRef.current=()=>{};document.removeEventListener("visibilitychange",onVisible);void supabase.removeChannel(channel);};
  },[scope,organizationId,targetUserId]);
  return {rows:snapshot.scope===scope?snapshot.rows:[],ready:snapshot.scope===scope&&snapshot.ready,refresh};
}

export async function requestRemotePbxCommand(org:string,queue:string,extension:string,action:RemotePbxAction) {
  const {data,error}=await pbxRequest(signal=>supabase.rpc("pbx_request_remote_extension_command",{
    p_org:org,p_queue:queue,p_extension:extension,p_action:action
  }).abortSignal(signal),"Comando do ramal");
  if(error||typeof data!=="string")throw new Error(error?.message||"Comando não confirmado.");
  return data;
}
export async function claimRemotePbxCommand(command:RemotePbxCommand,endpoint:string,token:string,alreadyConnected:boolean) {
  const {data,error}=await pbxRequest(signal=>supabase.rpc("pbx_claim_remote_extension_command",{
    p_id:command.id,p_org:command.organization_id,p_endpoint:endpoint,p_token:token,p_already_connected:alreadyConnected
  }).abortSignal(signal),"Recebimento do comando");
  return !error&&data===true;
}
export async function finishRemotePbxCommand(command:RemotePbxCommand,token:string,result:RemotePbxResult) {
  const {data,error}=await pbxRequest(signal=>supabase.rpc("pbx_finish_remote_extension_command",{
    p_id:command.id,p_org:command.organization_id,p_token:token,p_result:result
  }).abortSignal(signal),"Confirmação do comando");
  return !error&&data===true;
}
