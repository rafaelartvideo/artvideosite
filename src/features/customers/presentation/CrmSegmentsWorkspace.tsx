import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminPage, Section, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { formatPhone } from "@/shared/domain/formatters";

const lifecycleOptions=[{value:"all",label:"Todas as classificações"},{value:"unclassified",label:"Não classificado"},{value:"new",label:"Novo cliente"},{value:"active",label:"Ativo"},{value:"recurring",label:"Recorrente"},{value:"at_risk",label:"Em risco"},{value:"inactive",label:"Inativo"}];
const originOptions=[{value:"all",label:"Todas as origens"},{value:"unknown",label:"Não informada"},{value:"whatsapp",label:"WhatsApp"},{value:"phone",label:"Telefone"},{value:"site",label:"Site"},{value:"referral",label:"Indicação"},{value:"store",label:"Loja física"},{value:"other",label:"Outra"}];
type SegmentRow={entity_id:string;lifecycle:string;origin:string;tags:string[];entity:{id:string;name:string;phone:string|null;whatsapp:string|null;is_active:boolean}};
const label=(opts:{value:string;label:string}[],value:string)=>opts.find(x=>x.value===value)?.label||"—";
const SIZE=30;
export function CrmSegmentsWorkspace({organizationId,onClose,onOpenCustomer}:{organizationId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void}){
  const {activeOrganizationId,user,hasPermission}=useAuth();
  const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
  const [lifecycle,setLifecycle]=useState("all");
  const [origin,setOrigin]=useState("all");
  const [tag,setTag]=useState("");
  const [search,setSearch]=useState("");
  const [filters,setFilters]=useState({tag:"",search:""});
  useEffect(()=>{const timer=window.setTimeout(()=>setFilters({tag:tag.trim(),search:search.trim().replace(/[%_,.():\\]/g," ").slice(0,100)}),300);return ()=>window.clearTimeout(timer);},[tag,search]);
  const q=useProgressiveItemsQuery({queryKey:["crm-segments",organizationId,user?.id,lifecycle,origin,filters,1],pageSize:SIZE,enabled,retry:false,staleTime:30_000,queryFn:async(page)=>{
    let request=supabase.from("crm_customer_relationships").select("entity_id,lifecycle,origin,tags,entity:entities!inner(id,name,phone,whatsapp,is_active)",{count:"exact"}).eq("organization_id",organizationId).eq("entity.organization_id",organizationId).eq("entity.is_active",true);
    if(lifecycle!=="all")request=request.eq("lifecycle",lifecycle);
    if(origin!=="all")request=request.eq("origin",origin);
    if(filters.tag)request=request.contains("tags",[filters.tag]);
    if(filters.search)request=request.ilike("entity.name","%"+filters.search+"%");
    const {data,error,count}=await request.order("entity_id",{ascending:true}).range((page-1)*SIZE,page*SIZE-1);
    if(error)throw error;
    return {items:(data||[]) as unknown as SegmentRow[],total:count||0};
  }});
  if(!enabled)return null;
  return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Segmentação de clientes" subtitle="Consulte públicos por perfil comercial" maxW="max-w-7xl">
    <div className="space-y-4 p-4 sm:p-5">
      <Section title="Selecionar público" actions={<BtnSecondary onClick={()=>{setLifecycle("all");setOrigin("all");setSearch("");setTag("");}}>Limpar filtros</BtnSecondary>}>
        <p className="mb-3 text-xs text-muted-foreground">Nesta primeira versão, são considerados clientes com relacionamento comercial registrado e cadastro ativo. Nenhuma mensagem é enviada.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs font-bold text-muted-foreground">Nome<input className={INPUT+" mt-1 w-full"} value={search} maxLength={100} onChange={e=>setSearch(e.target.value)} placeholder="Buscar cliente"/></label>
          <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Classificação</label><AdminSelect ariaLabel="Classificação" value={lifecycle} options={lifecycleOptions} onValueChange={setLifecycle}/></div>
          <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Origem</label><AdminSelect ariaLabel="Origem" value={origin} options={originOptions} onValueChange={setOrigin}/></div>
          <label className="block text-xs font-bold text-muted-foreground">Etiqueta exata<input className={INPUT+" mt-1 w-full"} value={tag} maxLength={80} onChange={e=>setTag(e.target.value)} placeholder="Ex.: VIP"/></label>
        </div>
      </Section>
      <Section title={q.data?String(q.data.total)+" clientes no público":"Público selecionado"}>
        {q.isError?<p className="text-sm text-destructive">Não foi possível consultar o público.</p>:q.isPending?<p className="text-xs text-muted-foreground">Consultando público…</p>:!q.data?.items.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhum cliente neste segmento. Classifique os clientes na ficha de relacionamento comercial.</p>:<AdminProgressiveTable {...q.progressive} className="[&_th]:md:py-2 [&_td]:md:py-2.5">
          <div className="overflow-x-auto"><table className="min-w-[650px] text-left text-xs"><thead><tr><th>Cliente</th><th>Contato</th><th>Classificação</th><th>Origem</th><th>Etiquetas</th><th>Ações</th></tr></thead><tbody>{q.data.items.map(row=><tr key={row.entity_id}><td className="font-semibold">{row.entity.name}</td><td>{formatPhone(row.entity.whatsapp||row.entity.phone)||"—"}</td><td>{label(lifecycleOptions,row.lifecycle)}</td><td>{label(originOptions,row.origin)}</td><td><div className="flex flex-wrap gap-1">{row.tags.map(t=><span key={t} className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">{t}</span>)}</div></td><td><BtnSecondary onClick={()=>onOpenCustomer(row.entity_id)}>Abrir cliente</BtnSecondary></td></tr>)}</tbody></table></div>
        </AdminProgressiveTable>}
      </Section>
    </div>
  </AdminPage>;
}
