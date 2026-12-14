import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {useAuth} from "@/lib/auth";
import {supabase} from "@/lib/supabase";
import {AdminPage,AdminDialog,Section,BtnPrimary,BtnSecondary} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect,INPUT} from "@/shared/ui/admin/AdminFormControls";
import {AdminProgressiveTable} from "@/shared/ui/admin/AdminProgressiveTable";
import {useProgressiveItemsQuery} from "@/shared/application/useProgressivePageQuery";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {formatDateTime} from "@/shared/domain/formatters";

const objectives=[{value:"reactivation",label:"Reativar clientes"},{value:"promotion",label:"Oferta ou promoção"},{value:"relationship",label:"Relacionamento"},{value:"other",label:"Outro"}];
type Audience={name:string;lifecycle:string;origin:string;tag:string;search:string;recency:string};
type Saved=Audience&{id:string};
type Draft={id:string;name:string;objective:string;message:string;segment_name:string;archived:boolean;updated_at:string};
type Preview={total:number;eligible:number;without_number:number;blocked:number;shared_number:number;without_permission:number};
const all:Audience={name:"Todos os clientes ativos",lifecycle:"all",origin:"all",tag:"",search:"",recency:"all"};
const money=(v:number)=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});

function CampaignEditor({organizationId,draft,onClose,onSaved}:{organizationId:string;draft:Draft|null;onClose:()=>void;onSaved:()=>void}){
 const {user,activeOrganizationId,hasPermission}=useAuth();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&(hasPermission("customers.edit")||hasPermission("customers.update"))&&hasPermission("customers.view");
 const finance=hasPermission("finance.receivables.view");
 const [name,setName]=useState(draft?.name||"");const [objective,setObjective]=useState(draft?.objective||"reactivation");const [message,setMessage]=useState(draft?.message||"");const [audience,setAudience]=useState("");const [busy,setBusy]=useState(false);
 const saved=useQuery({queryKey:["crm-saved-segments",organizationId,user?.id],enabled:enabled&&!draft,queryFn:async()=>{const {data,error}=await supabase.from("crm_saved_segments").select("id,name,lifecycle,origin,tag,search,recency").eq("organization_id",organizationId).order("name");if(error)throw error;return (data||[]) as Saved[];}});
 const options:Saved[]=[{...all,id:"all"},...(finance?[{...all,id:"reactivation",name:"Possível reativação (mais de 180 dias)",recency:"reactivation"},{...all,id:"recent",name:"Clientes recentes (até 90 dias)",recency:"recent"}]:[]),...(saved.data||[]).filter(x=>finance||x.recency==="all")];
 const selected=options.find(x=>x.id===audience);
 const save=async()=>{if(!enabled||busy||name.trim().length<2||(!draft&&!selected))return;setBusy(true);try{
 const fields={name:name.trim(),objective,message:message.trim()};
 const result=draft?await supabase.from("crm_campaign_drafts").update(fields).eq("organization_id",organizationId).eq("id",draft.id).eq("updated_at",draft.updated_at).eq("archived",false).select("id").single():await supabase.from("crm_campaign_drafts").insert({...fields,organization_id:organizationId,segment_name:selected!.name,lifecycle:selected!.lifecycle,origin:selected!.origin,tag:selected!.tag,search:selected!.search,recency:selected!.recency}).select("id").single();
 if(result.error)throw result.error;notifyAdmin("Rascunho salvo. Nenhuma mensagem enviada.","success");onSaved();
 }catch{notifyAdmin("Não foi possível salvar. Confira os dados ou atualize a lista.","error");}finally{setBusy(false);}};
 if(!enabled)return null;
 return <AdminDialog open onClose={()=>{if(!busy)onClose();}} title={draft?"Editar campanha":"Nova campanha"} className="max-w-2xl" footer={<div className="flex justify-end gap-2"><BtnSecondary disabled={busy} onClick={onClose}>Cancelar</BtnSecondary><BtnPrimary loading={busy} disabled={name.trim().length<2||(!draft&&!selected)} onClick={()=>void save()}>Salvar rascunho</BtnPrimary></div>}>
 <div className="space-y-3"><label className="block text-xs font-semibold">Nome da campanha<input className={INPUT+" mt-1 w-full"} value={name} maxLength={120} onChange={e=>setName(e.target.value)} placeholder="Ex.: Revisão de equipamentos"/></label>
 <div><p className="mb-1 text-xs font-semibold">Objetivo</p><AdminSelect ariaLabel="Objetivo" options={objectives} value={objective} onValueChange={setObjective}/></div>
 <div><p className="mb-1 text-xs font-semibold">Público</p>{draft?<p className="text-sm">{draft.segment_name}</p>:<AdminSelect ariaLabel="Público" value={audience||"none"} options={[{value:"none",label:"Selecione o público"},...options.map(x=>({value:x.id,label:x.name}))]} onValueChange={v=>setAudience(v==="none"?"":v)}/>}</div>
 {saved.isError&&!draft&&<p className="text-xs text-destructive">Segmentos salvos indisponíveis.</p>}
 <p className="text-xs text-muted-foreground">Os critérios do público são preservados no rascunho, e os clientes são recalculados na revisão. Para mudar os critérios, crie outro rascunho.</p>
 <label className="block text-xs font-semibold">Mensagem planejada<textarea className={INPUT+" mt-1 min-h-28 w-full py-2"} maxLength={1600} value={message} onChange={e=>setMessage(e.target.value)} placeholder="Escreva a mensagem que será revisada antes de um futuro envio."/></label><p className="text-xs text-muted-foreground">{message.length}/1600 · O texto é um rascunho, ainda não é um modelo aprovado pelo WhatsApp.</p></div>
 </AdminDialog>;
}
function CampaignPreview({organizationId,draft,onClose}:{organizationId:string;draft:Draft;onClose:()=>void}){
 const {user}=useAuth();const [rate,setRate]=useState("");
 const q=useQuery({queryKey:["crm-campaign-preview",organizationId,user?.id,draft.id],retry:false,staleTime:0,queryFn:async()=>{const {data,error}=await supabase.rpc("crm_campaign_preview",{p_org:organizationId,p_campaign:draft.id});if(error||!data?.[0])throw Error("Revisão indisponível");return data[0] as Preview;}});
 const unit=Number(rate.replace(",","."));
 return <AdminDialog open onClose={onClose} title="Revisar campanha" description={draft.name} className="max-w-2xl"><div className="space-y-3">
 <p className="text-xs text-muted-foreground">Público: {draft.segment_name}. A revisão é uma estimativa com os dados acessíveis atualmente; nenhum destinatário é reservado ou enviado.</p>
 {q.isError?<p className="text-sm text-destructive">Não foi possível revisar este público.</p>:q.isPending?<p className="py-6 text-center text-xs text-muted-foreground">Calculando público…</p>:<><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{[{t:"Clientes no público",v:q.data.total},{t:"Elegíveis na revisão",v:q.data.eligible},{t:"Sem autorização",v:q.data.without_permission},{t:"Bloqueados",v:q.data.blocked},{t:"Sem número válido",v:q.data.without_number},{t:"Número compartilhado",v:q.data.shared_number}].map(x=><div key={x.t} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{x.t}</p><p className="text-lg font-semibold">{x.v}</p></div>)}</div><BtnSecondary disabled={q.isFetching} onClick={()=>void q.refetch()}>Atualizar revisão</BtnSecondary><div className="rounded-lg border border-border p-3"><label className="block text-xs font-semibold">Tarifa estimada por mensagem (R$)<input className={INPUT+" mt-1 w-full"} inputMode="decimal" value={rate} onChange={e=>setRate(e.target.value)} placeholder="Informe a tarifa do fornecedor"/></label>{rate.trim()&&Number.isFinite(unit)&&unit>=0&&<p className="mt-2 text-sm font-semibold">Estimativa de 1 mensagem por elegível: {money(unit*Number(q.data.eligible))}</p>}<p className="mt-1 text-xs text-muted-foreground">Sem impostos, taxas adicionais ou novas tentativas. Não representa cobrança real.</p></div></>}
 <div className="rounded-lg border border-border p-3"><p className="mb-1 text-xs font-semibold">Mensagem planejada</p><p className="whitespace-pre-wrap break-words text-sm">{draft.message||"Ainda não definida."}</p></div><p className="text-xs text-muted-foreground">A integração oficial do WhatsApp, a aprovação do modelo e a verificação final de autorização ainda são necessárias para permitir envios.</p>
 </div></AdminDialog>;
}
export function CrmCampaignsWorkspace({organizationId,onClose}:{organizationId:string;onClose:()=>void}){
 const {activeOrganizationId,user,hasPermission}=useAuth();const qc=useQueryClient();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const canWrite=enabled&&(hasPermission("customers.edit")||hasPermission("customers.update"));
 const [archived,setArchived]=useState(false);const [editor,setEditor]=useState<{draft:Draft|null}|null>(null);const [preview,setPreview]=useState<Draft|null>(null);const [confirm,setConfirm]=useState<Draft|null>(null);const [busy,setBusy]=useState(false);
 const key=["crm-campaigns",organizationId,user?.id];
 const q=useProgressiveItemsQuery({queryKey:[...key,archived,1],pageSize:30,enabled,retry:false,queryFn:async(page)=>{const {data,error,count}=await supabase.from("crm_campaign_drafts").select("id,name,objective,message,segment_name,archived,updated_at",{count:"exact"}).eq("organization_id",organizationId).eq("archived",archived).order("updated_at",{ascending:false}).order("id").range((page-1)*30,page*30-1);if(error)throw error;return {items:(data||[]) as Draft[],total:count||0};}});
 const refresh=()=>void qc.invalidateQueries({queryKey:key});
 const archive=async()=>{if(!canWrite||!confirm||busy)return;setBusy(true);try{const {error}=await supabase.from("crm_campaign_drafts").update({archived:!confirm.archived}).eq("organization_id",organizationId).eq("id",confirm.id).eq("updated_at",confirm.updated_at).select("id").single();if(error)throw error;setConfirm(null);refresh();notifyAdmin("Rascunho atualizado.","success");}catch{notifyAdmin("Não foi possível atualizar o rascunho.","error");}finally{setBusy(false);}};
 if(!enabled)return null;
 return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Campanhas" subtitle="Prepare públicos e mensagens sem disparos automáticos" maxW="max-w-7xl"><div className="space-y-4 p-4 sm:p-5">
 <Section title="Campanhas" actions={canWrite?<BtnPrimary onClick={()=>setEditor({draft:null})}>Nova campanha</BtnPrimary>:undefined}>
 <div className="mb-3 flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Planejamento e revisão · envio ainda indisponível</p><AdminSelect ariaLabel="Situação" value={archived?"archived":"draft"} options={[{value:"draft",label:"Rascunhos"},{value:"archived",label:"Arquivadas"}]} onValueChange={v=>setArchived(v==="archived")}/></div>
 {confirm&&<div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-xs">{confirm.archived?"Restaurar":"Arquivar"} {confirm.name}?<BtnSecondary disabled={busy} onClick={()=>setConfirm(null)}>Cancelar</BtnSecondary><BtnPrimary loading={busy} onClick={()=>void archive()}>Confirmar</BtnPrimary></div>}
 {q.isError?<p className="text-sm text-destructive">Não foi possível consultar campanhas.</p>:q.isPending?<p className="text-xs text-muted-foreground">Consultando campanhas…</p>:!q.data?.items.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhuma campanha nesta situação.</p>:<AdminProgressiveTable {...q.progressive}><div className="overflow-x-auto"><table className="min-w-[650px] text-left text-xs"><thead><tr><th>Campanha</th><th>Objetivo</th><th>Público</th><th>Atualização</th><th>Ações</th></tr></thead><tbody>{q.data.items.map(d=><tr key={d.id}><td className="font-semibold">{d.name}</td><td>{objectives.find(o=>o.value===d.objective)?.label}</td><td>{d.segment_name}</td><td>{formatDateTime(d.updated_at,"—")}</td><td><div className="flex flex-wrap gap-1">{!d.archived&&<BtnSecondary onClick={()=>setPreview(d)}>Revisar</BtnSecondary>}{canWrite&&!d.archived&&<BtnSecondary onClick={()=>setEditor({draft:d})}>Editar</BtnSecondary>}{canWrite&&<BtnSecondary onClick={()=>setConfirm(d)}>{d.archived?"Restaurar":"Arquivar"}</BtnSecondary>}</div></td></tr>)}</tbody></table></div></AdminProgressiveTable>}
 </Section></div>
 {editor&&<CampaignEditor key={editor.draft?.id||"new"} organizationId={organizationId} draft={editor.draft} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);refresh();}}/>}{preview&&<CampaignPreview key={preview.id} organizationId={organizationId} draft={preview} onClose={()=>setPreview(null)}/>}
 </AdminPage>;
}
