import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth";
import {supabase} from "@/lib/supabase";
import {BtnSecondary,BtnPrimary} from "@/shared/ui/admin/AdminLayout";
import {INPUT,AdminSelect} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {formatDateTime} from "@/shared/domain/formatters";

type Event={id:string;destination:string;decision:string;evidence:string;created_at:string};
export function CustomerMarketingPermission({organizationId,entityId,canEdit}:{organizationId:string;entityId:string;canEdit:boolean}){
 const {user,activeOrganizationId,hasPermission}=useAuth();const qc=useQueryClient();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const canWrite=enabled&&canEdit;
 const [open,setOpen]=useState(false);const [decision,setDecision]=useState("revoked");const [evidence,setEvidence]=useState("");const [busy,setBusy]=useState(false);
 const key=["crm-marketing-contact",organizationId,entityId,user?.id];
 const q=useQuery({queryKey:key,enabled,retry:false,staleTime:30000,queryFn:async()=>{
 const {data,error}=await supabase.from("crm_marketing_contact_events").select("id,destination,decision,evidence,created_at").eq("organization_id",organizationId).eq("entity_id",entityId).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(10);
 if(error)throw error;return (data||[]) as Event[];
 }});
 const save=async()=>{if(!canWrite||busy||evidence.trim().length<5)return;setBusy(true);try{
 const {error}=await supabase.rpc("crm_register_marketing_contact",{p_org:organizationId,p_entity:entityId,p_decision:decision,p_evidence:evidence.trim()});if(error)throw error;
 setOpen(false);setEvidence("");void qc.invalidateQueries({queryKey:key});void qc.invalidateQueries({queryKey:["crm-campaign-preview",organizationId]});notifyAdmin("Preferência de marketing registrada.","success");
 }catch{notifyAdmin("Não foi possível registrar. Confira o número do cliente e as permissões.","error");}finally{setBusy(false);}};
 if(!enabled)return null;
 const latest=q.data?.[0];
 return <div className="mt-3 space-y-2 border-t border-border pt-3">
 <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs font-semibold">Autorização de marketing por WhatsApp</p><p className="text-xs text-muted-foreground">{q.isError?"Consulta indisponível":q.isPending?"Consultando…":latest?(latest.decision==="granted"?"Último registro: autorizado":"Último registro: recusado")+" · "+formatDateTime(latest.created_at,"—"):"Sem autorização registrada"}</p></div>{canWrite&&<BtnSecondary disabled={busy} onClick={()=>{setOpen(v=>!v);setDecision("revoked");setEvidence("");}}>{open?"Cancelar":"Registrar preferência"}</BtnSecondary>}</div>
 <p className="text-xs text-muted-foreground">A autorização é vinculada ao número registrado no momento da confirmação. Mudanças de número exigem nova autorização. Preferência de canal não equivale a consentimento.</p>
 {open&&canWrite&&<div className="space-y-2 rounded-lg border border-border p-3"><AdminSelect ariaLabel="Decisão do cliente" value={decision} onValueChange={setDecision} options={[{value:"revoked",label:"Recusou ou solicitou descadastro"},{value:"granted",label:"Autorizou expressamente mensagens de marketing"}]}/><label className="block text-xs font-semibold">Origem da confirmação / evidência<textarea className={INPUT+" mt-1 min-h-16 w-full"} value={evidence} onChange={e=>setEvidence(e.target.value)} maxLength={500} placeholder="Ex.: confirmação do cliente no atendimento, protocolo e data"/></label><p className="text-xs text-muted-foreground">Registre apenas uma decisão real do cliente. Não copie dados sensíveis para este campo.</p><div className="flex justify-end"><BtnPrimary loading={busy} disabled={evidence.trim().length<5} onClick={()=>void save()}>Registrar</BtnPrimary></div></div>}
 {latest&&<details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Últimos registros</summary><div className="mt-2 divide-y divide-border">{q.data?.map(e=><div key={e.id} className="py-2"><p>{e.decision==="granted"?"Autorização":"Descadastro"} · {formatDateTime(e.created_at,"—")} · final {e.destination.slice(-4)}</p><p className="break-words">{e.evidence}</p></div>)}</div></details>}
 </div>;
}