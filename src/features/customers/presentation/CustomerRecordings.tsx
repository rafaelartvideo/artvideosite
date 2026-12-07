import { useEffect,useRef,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Mic,Play } from "lucide-react";
import { supabase,supabaseUrl } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { AdminDialog,BtnSecondary,Section } from "@/shared/ui/admin/AdminLayout";
import { createRecordingsApi,formatRecordingDuration,type RecordingPage,type RecordingRow } from "@/features/telephony/application/recordings";

function RecordingsList({organizationId,customerId}:{organizationId:string;customerId:string}){
 const {user}=useAuth();const [page,setPage]=useState(1);const [url,setUrl]=useState("");const [selected,setSelected]=useState("");const [busy,setBusy]=useState("");const [error,setError]=useState("");
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>{request.current?.abort();},[]);
 const q=useQuery({queryKey:["crm-customer-recordings",organizationId,user?.id,customerId,page],retry:false,staleTime:30000,queryFn:async({signal})=>{
  const {data,error}=await supabase.rpc("crm_customer_recordings",{p_organization_id:organizationId,p_customer_id:customerId,p_page:page,p_page_size:20}).abortSignal(signal);
  if(error)throw error;return data as RecordingPage;
 }});
 const play=async(row:RecordingRow)=>{request.current?.abort();const ctl=new AbortController();request.current=ctl;setBusy(row.id);setError("");setUrl("");setSelected("");
 try{const value=await createRecordingsApi(supabase,organizationId,ctl.signal).playback(row.id,supabaseUrl);if(!ctl.signal.aborted){setUrl(value);setSelected(row.id);}}catch{if(!ctl.signal.aborted)setError("Não foi possível acessar a gravação.");}finally{if(!ctl.signal.aborted)setBusy("");}};
 return <div className="space-y-3"><p className="text-xs text-muted-foreground">Gravações disponíveis dos números atualmente vinculados ao cliente. Números compartilhados ou não identificados não são associados automaticamente.</p>{error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
 {q.isError?<p className="text-sm text-destructive">Não foi possível consultar as gravações.</p>:q.isPending?<p className="py-4 text-center text-xs text-muted-foreground">Consultando gravações…</p>:!q.data?.rows.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhuma gravação disponível.</p>:<><div className="divide-y divide-border">{q.data.rows.map(row=><div key={row.id} className="space-y-2 py-3"><div className="flex items-center justify-between gap-2"><div><p className="text-xs font-semibold">{new Date(row.started_at).toLocaleString("pt-BR")} · {row.scope==="inbound"?"Recebida":"Realizada"}</p><p className="text-xs text-muted-foreground">{row.contact_number||"—"} · {formatRecordingDuration(row.duration_seconds)}{row.employee_name?" · "+row.employee_name:""}</p></div><BtnSecondary disabled={!!busy} onClick={()=>void play(row)}><Play size={14}/>{busy===row.id?"Preparando…":"Ouvir"}</BtnSecondary></div>{selected===row.id&&url&&<audio controls preload="metadata" src={url} className="w-full" onError={()=>setError("Áudio indisponível. Clique em Ouvir novamente.")}/>}</div>)}</div><div className="flex items-center justify-between text-xs text-muted-foreground"><span>{q.data.total} gravações</span><div className="flex gap-2"><BtnSecondary disabled={page<=1} onClick={()=>{setPage(p=>p-1);setUrl("");}}>Anterior</BtnSecondary><BtnSecondary disabled={page*20>=q.data.total} onClick={()=>{setPage(p=>p+1);setUrl("");}}>Próxima</BtnSecondary></div></div></>}
 </div>;
}
export function CustomerRecordings({organizationId,customerId,asButton=false,className,labelClassName}:{organizationId:string;customerId?:string|null;asButton?:boolean;className?:string;labelClassName?:string}){
 const {activeOrganizationId,hasPermission,user}=useAuth();const [open,setOpen]=useState(false);
 if(!customerId||!user?.id||activeOrganizationId!==organizationId||!hasPermission("customers.view")||!hasPermission("pbx.recordings.view"))return null;
 const list=<RecordingsList key={organizationId+":"+customerId+":"+user.id} organizationId={organizationId} customerId={customerId}/>;
 if(!asButton)return <Section title="Gravações de ligações" actions={<BtnSecondary onClick={()=>setOpen(v=>!v)}>{open?"Recolher":"Ver gravações"}</BtnSecondary>}>{open?list:<p className="text-xs text-muted-foreground">Consulte as chamadas gravadas deste cliente.</p>}</Section>;
 return <><button type="button" title="Gravações do cliente" aria-label="Gravações do cliente" className={className||"inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-primary"} onClick={()=>setOpen(true)}><Mic size={14}/><span className={labelClassName}>Gravações</span></button>{open&&<AdminDialog open onClose={()=>setOpen(false)} title="Gravações do cliente" className="max-w-3xl">{list}</AdminDialog>}</>;
}
