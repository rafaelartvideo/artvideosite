import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Copy,Download,Printer,RefreshCw,Server,ShieldCheck} from "lucide-react";
import {supabase} from "@/lib/supabase";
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
export function PrintServersPanel({org,uid,canCreate,canEdit}:{org:string;uid:string;canCreate:boolean;canEdit:boolean}){
 const query=usePrintServers(org,uid,true),qc=useQueryClient();
 const [name,setName]=useState("Recepção"),[busy,setBusy]=useState(false);
 const [pair,setPair]=useState<{server_id:string;code:string;expires_at:string}|null>(null);
 const refresh=()=>qc.invalidateQueries({queryKey:["print-center",org,uid,"servers"],exact:true});
 const issue=async(serverId:string|null)=>{
  const {data,error}=await db.rpc("issue_union_print_pairing",{p_organization_id:org,p_server_id:serverId,p_name:serverId?null:name.trim().slice(0,100)});
  if(error)throw error;setPair(data);await refresh();
 };
 const create=async()=>{
  if(!canCreate||busy||!name.trim())return;setBusy(true);setPair(null);
  try{await issue(null);}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 const change=async(s:PrintServer,rotate=false)=>{
  if(!canEdit||busy)return;
  if(!window.confirm(rotate?"Gerar código de pareamento? O agente atual será desconectado.":s.enabled?"Desativar servidor? Novos trabalhos serão bloqueados, mas o pareamento será preservado.":"Ativar este servidor?"))return;
  setBusy(true);setPair(null);
  try{if(rotate)await issue(s.id);else{const {error}=await db.from("union_print_servers").update({enabled:!s.enabled}).eq("organization_id",org).eq("id",s.id).select("id").single();if(error)throw error;await refresh();}}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 return <AdminCard className="space-y-4 p-4">
  <div className="flex items-center justify-between gap-2"><div><h2 className="text-sm font-bold">Servidores de impressão</h2><p className="mt-1 text-xs text-muted-foreground">Um agente Windows por computador que concentra as impressoras; demais estações não precisam instalar o agente.</p></div><AdminIconButton ariaLabel="Atualizar servidores" onClick={()=>void query.refetch()}><RefreshCw size={15}/></AdminIconButton></div>
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"><div className="min-w-0 flex-1"><p className="text-sm font-bold">Union Print Agent · Windows</p><p className="mt-1 text-xs text-muted-foreground">Instale no computador que compartilha as impressoras. Para as próximas versões, use Verificar atualizações dentro do agente.</p></div><a href="https://github.com/rafaelartvideo/artvideosite/releases/download/union-print-agent/UnionWorld-PrintAgent-windows-x64.zip" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground" target="_blank" rel="noopener noreferrer"><Download size={15}/> Baixar / atualizar agente</a></div>
  {canCreate&&<div className="flex flex-wrap items-end gap-3"><FInput label="Nome do servidor" value={name} onChange={e=>setName(e.target.value)} maxLength={100}/><AdminButton disabled={busy||!name.trim()} onClick={()=>void create()}><Server size={15}/> Cadastrar servidor</AdminButton></div>}
  {pair&&<div className="space-y-2 rounded-lg border border-border p-3"><p className="text-xs font-bold"><ShieldCheck size={14} className="mr-1 inline"/> Código de pareamento · uso único</p><p className="text-xs text-muted-foreground">Copie para o Union Print Agent. Expira às {new Date(pair.expires_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}. Não é necessário cadastrar e-mail ou acessar o Supabase.</p><div className="flex flex-wrap items-center gap-2"><code className="min-w-0 break-all text-xs">{pair.code}</code><AdminButton variant="secondary" size="sm" onClick={()=>void navigator.clipboard.writeText(pair.code).then(()=>notifyAdmin("Código copiado.","success")).catch(()=>notifyAdmin("Não foi possível copiar.","error"))}><Copy size={15}/> Copiar código</AdminButton></div></div>}
  <div className="divide-y divide-border">{query.isPending?<p className="p-3 text-sm text-muted-foreground">Consultando servidores...</p>:query.isError?<p className="p-3 text-sm text-destructive">Não foi possível consultar servidores.</p>:!query.data?.length?<p className="p-4 text-center text-sm text-muted-foreground">Nenhum servidor cadastrado.</p>:query.data.map(s=><div className="flex flex-wrap items-center justify-between gap-3 py-3" key={s.id}><div className="min-w-0 flex-1"><p className="text-sm font-bold">{s.name}</p><p className="text-xs text-muted-foreground">{!s.enabled?"Desativado":serverOnline(s)?"Conectado recentemente":s.printers.length?"Aguardando conexão":"Aguardando agente"} · {s.printers.length} impressora(s)</p><div className="mt-1 flex flex-wrap gap-1">{s.printers.map(p=><span key={p} className="rounded border border-border px-2 py-1 text-xs"><Printer size={12} className="mr-1 inline"/>{p}</span>)}</div></div>{canEdit&&<div className="flex flex-wrap gap-2"><AdminButton size="sm" variant="secondary" disabled={busy||!s.enabled} onClick={()=>void change(s,true)}>Parear servidor</AdminButton><AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void change(s)}>{s.enabled?"Desativar":"Ativar"}</AdminButton></div>}</div>)}</div>
 </AdminCard>;
}
export function ServerPrinterPicker({servers,value,onChange}:{servers:PrintServer[];value:string;onChange:(value:string)=>void}){
 return <AdminSelect value={value} onValueChange={onChange} ariaLabel="Impressora compartilhada" options={[{value:"none",label:"Selecione uma impressora compartilhada"},...servers.filter(serverOnline).flatMap(s=>s.printers.map(p=>({value:JSON.stringify([s.id,p]),label:s.name+" · "+p})))]}/>;
}
