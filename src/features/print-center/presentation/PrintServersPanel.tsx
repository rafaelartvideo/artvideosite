import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Copy,Download,Printer,RefreshCw,Server,ShieldCheck} from "lucide-react";
import {supabase,supabaseUrl} from "@/lib/supabase";
import {publicAnonKey} from "../../../../utils/supabase/info";
import {AdminButton,AdminCard,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {FInput,AdminSelect} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";

const db=supabase as any;
export type PrintServer={id:string;name:string;enabled:boolean;last_seen_at:string|null;printers:string[]};
export const serverOnline=(s:PrintServer)=>s.enabled&&!!s.last_seen_at&&Date.now()-new Date(s.last_seen_at).getTime()<7*60*1000;
export function usePrintServers(org:string,uid:string,enabled:boolean){
 return useQuery({queryKey:["print-center",org,uid,"servers"],enabled,staleTime:60_000,refetchOnWindowFocus:false,queryFn:async()=>{
  const {data,error}=await db.from("union_print_servers").select("id,name,enabled,last_seen_at,printers").eq("organization_id",org).order("name").limit(100);
  if(error)throw error;return (data||[]) as PrintServer[];
 }});
}
async function credential(){
 const raw=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw));
 return {raw,hash:Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("")};
}
export function PrintServersPanel({org,uid,canCreate,canEdit}:{org:string;uid:string;canCreate:boolean;canEdit:boolean}){
 const query=usePrintServers(org,uid,true),qc=useQueryClient();
 const [name,setName]=useState("Recepção"),[busy,setBusy]=useState(false);
 const [pair,setPair]=useState<{id:string;token:string}|null>(null);
 const refresh=()=>qc.invalidateQueries({queryKey:["print-center",org,uid,"servers"],exact:true});
 const create=async()=>{
  if(!canCreate||busy||!name.trim())return;setBusy(true);setPair(null);
  try{const c=await credential();const {data,error}=await db.from("union_print_servers").insert({organization_id:org,name:name.trim().slice(0,100),token_hash:c.hash}).select("id").single();if(error)throw error;setPair({id:data.id,token:c.raw});await refresh();}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 const change=async(s:PrintServer,rotate=false)=>{
  if(!canEdit||busy)return;
  if(!window.confirm(rotate?"Gerar outra chave? O agente atual será desconectado.":s.enabled?"Desativar servidor? Novos trabalhos serão bloqueados.":"Ativar este servidor?"))return;
  setBusy(true);setPair(null);
  try{const c=rotate?await credential():null;const {error}=await db.from("union_print_servers").update(c?{token_hash:c.hash}:{enabled:!s.enabled}).eq("organization_id",org).eq("id",s.id).select("id").single();if(error)throw error;if(c)setPair({id:s.id,token:c.raw});await refresh();}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 const download=()=>{
  if(!pair)return;
  const config={sources:[{kind:"crm",url:supabaseUrl,publicKey:publicAnonKey,email:"",password:"",token:pair.token,serverId:pair.id,allowedPrinters:[]}]};
  const blob=new Blob([JSON.stringify(config,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="server.json";a.click();URL.revokeObjectURL(url);
 };
 return <AdminCard className="space-y-4 p-4">
  <div className="flex items-center justify-between gap-2"><div><h2 className="text-sm font-bold">Servidores de impressão</h2><p className="mt-1 text-xs text-muted-foreground">Um agente Windows por computador que concentra as impressoras; demais estações não precisam instalar o agente.</p></div><AdminIconButton ariaLabel="Atualizar servidores" onClick={()=>void query.refetch()}><RefreshCw size={15}/></AdminIconButton></div>
  {canCreate&&<div className="flex flex-wrap items-end gap-3"><FInput label="Nome do servidor" value={name} onChange={e=>setName(e.target.value)} maxLength={100}/><AdminButton disabled={busy||!name.trim()} onClick={()=>void create()}><Server size={15}/> Cadastrar servidor</AdminButton></div>}
  {pair&&<div className="space-y-2 rounded-lg border border-border p-3"><p className="text-xs font-bold"><ShieldCheck size={14} className="mr-1 inline"/> Chave exibida apenas nesta operação.</p><p className="text-xs text-muted-foreground">Baixe a configuração e complete com as credenciais da conta exclusiva do agente. Não compartilhe o arquivo.</p><div className="flex flex-wrap gap-2"><AdminButton variant="secondary" size="sm" onClick={download}><Download size={15}/> Baixar server.json</AdminButton><AdminButton variant="secondary" size="sm" onClick={()=>void navigator.clipboard.writeText(pair.token).then(()=>notifyAdmin("Chave copiada.","success")).catch(()=>notifyAdmin("Não foi possível copiar.","error"))}><Copy size={15}/> Copiar chave</AdminButton></div></div>}
  <div className="divide-y divide-border">{query.isPending?<p className="p-3 text-sm text-muted-foreground">Consultando servidores...</p>:query.isError?<p className="p-3 text-sm text-destructive">Não foi possível consultar servidores.</p>:!query.data?.length?<p className="p-4 text-center text-sm text-muted-foreground">Nenhum servidor cadastrado.</p>:query.data.map(s=><div className="flex flex-wrap items-center justify-between gap-3 py-3" key={s.id}><div className="min-w-0 flex-1"><p className="text-sm font-bold">{s.name}</p><p className="text-xs text-muted-foreground">{!s.enabled?"Desativado":serverOnline(s)?"Conectado recentemente":"Offline"} · {s.printers.length} impressora(s)</p><div className="mt-1 flex flex-wrap gap-1">{s.printers.map(p=><span key={p} className="rounded border border-border px-2 py-1 text-xs"><Printer size={12} className="mr-1 inline"/>{p}</span>)}</div></div>{canEdit&&<div className="flex flex-wrap gap-2"><AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void change(s,true)}>Nova chave</AdminButton><AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void change(s)}>{s.enabled?"Desativar":"Ativar"}</AdminButton></div>}</div>)}</div>
 </AdminCard>;
}
export function ServerPrinterPicker({servers,value,onChange}:{servers:PrintServer[];value:string;onChange:(value:string)=>void}){
 return <AdminSelect value={value} onValueChange={onChange} ariaLabel="Impressora compartilhada" options={[{value:"none",label:"Selecione uma impressora compartilhada"},...servers.filter(serverOnline).flatMap(s=>s.printers.map(p=>({value:JSON.stringify([s.id,p]),label:s.name+" · "+p})))]}/>;
}
