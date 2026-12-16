import {AdminSearchTextField} from "@/shared/ui/admin/AdminSearchPanel";
import {useState,useEffect} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {Link2,Unlink,Images,ArrowLeft} from "lucide-react";
import {supabase} from "@/lib/supabase";
import {useAuth} from "@/lib/auth";
import {AdminDialog,AdminButton,BtnSecondary,AdminSectionEmpty} from "@/shared/ui/admin/AdminLayout";
import {AdminSubsectionTabs} from "@/shared/ui/admin/AdminSubsectionTabs";
import {AdminProgressiveTable} from "@/shared/ui/admin/AdminProgressiveTable";
import {useProgressiveItemsQuery} from "@/shared/application/useProgressivePageQuery";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {CreativeThumbnail,withCreativeThumbnails,creativeType,CREATIVE_BUCKET,type CreativeAsset} from "./CrmCreativeCards";
export function CrmCampaignCreativeManager({organizationId,campaignId,campaignName,contentId,contentTitle,canWrite,onClose}:{organizationId:string;campaignId:string;campaignName:string;contentId?:string;contentTitle?:string;canWrite:boolean;onClose:()=>void}){
 const {user,activeOrganizationId,hasPermission}=useAuth();const qc=useQueryClient();
 const allowed=activeOrganizationId===organizationId&&!!user?.id&&hasPermission("customers.view");
 const writable=allowed&&canWrite&&(hasPermission("customers.edit")||hasPermission("customers.update"));
 const [tab,setTab]=useState<"linked"|"library">("linked");const [busy,setBusy]=useState<string|null>(null);const [preview,setPreview]=useState<{asset:CreativeAsset;url:string}|null>(null);const [opening,setOpening]=useState(false);
 const [search,setSearch]=useState("");const [term,setTerm]=useState("");
 useEffect(()=>{const timer=setTimeout(()=>setTerm(search.trim().replace(/[%_\\]/g," ").slice(0,100)),300);return()=>clearTimeout(timer);},[search]);
 const key=["crm-campaign-creative-manager",organizationId,user?.id,campaignId,contentId||"campaign"];
 const q=useProgressiveItemsQuery({queryKey:[...key,tab,term,1],pageSize:24,enabled:allowed,retry:false,staleTime:60000,refetchInterval:false,queryFn:async(page)=>{
 const relation=contentId?(tab==="linked"?"links:crm_content_creative_links!inner(content_id),campaign_links:crm_campaign_creative_links!inner(campaign_id)":"links:crm_content_creative_links(content_id),campaign_links:crm_campaign_creative_links!inner(campaign_id)"):(tab==="linked"?"links:crm_campaign_creative_links!inner(campaign_id)":"links:crm_campaign_creative_links(campaign_id)");
 let req=supabase.from("crm_creatives").select("id,title,description,storage_path,mime_type,byte_size,archived,updated_at,"+relation,{count:"exact"}).eq("organization_id",organizationId);
 if(contentId)req=req.eq("links.content_id",contentId).eq("campaign_links.campaign_id",campaignId);else req=req.eq("links.campaign_id",campaignId);
 if(tab==="library")req=req.eq("archived",false);if(term)req=req.ilike("title","%"+term+"%");
 const {data,error,count}=await req.order("created_at",{ascending:false}).order("id").range((page-1)*24,page*24-1);if(error)throw error;
 const assets=(data||[]) as unknown as (CreativeAsset&{links:{campaign_id?:string;content_id?:string}[]})[];
 return {items:await withCreativeThumbnails(assets.map(a=>({...a,linked:!!a.links?.length}))),total:count||0};
 }});
 const mutate=async(a:CreativeAsset)=>{if(!writable||busy||(!a.linked&&a.archived))return;setBusy(a.id);try{
 const r=contentId?(a.linked?await supabase.from("crm_content_creative_links").delete().eq("organization_id",organizationId).eq("campaign_id",campaignId).eq("content_id",contentId).eq("creative_id",a.id).select("creative_id").single():await supabase.from("crm_content_creative_links").insert({organization_id:organizationId,campaign_id:campaignId,content_id:contentId,creative_id:a.id})):a.linked?await supabase.from("crm_campaign_creative_links").delete().eq("organization_id",organizationId).eq("campaign_id",campaignId).eq("creative_id",a.id).select("creative_id").single():await supabase.from("crm_campaign_creative_links").insert({organization_id:organizationId,campaign_id:campaignId,creative_id:a.id});
 if(r.error)throw r.error;
 await Promise.all([qc.invalidateQueries({queryKey:key}),qc.invalidateQueries({queryKey:["crm-campaign-creatives",organizationId]}),qc.invalidateQueries({queryKey:["crm-creative-links",organizationId]}),qc.invalidateQueries({queryKey:["crm-content-calendar",organizationId]}),qc.invalidateQueries({queryKey:["crm-campaigns",organizationId]}),qc.invalidateQueries({queryKey:["crm-campaign-creative-manager",organizationId]})]);notifyAdmin(a.linked?"Criativo desvinculado.":"Criativo vinculado.","success");
 }catch(error){notifyAdmin((error as {code?:string})?.code==="23503"?"Este criativo está vinculado a um conteúdo. Remova o vínculo no conteúdo antes de desvincular da campanha.":"Não foi possível atualizar o vínculo.","error");}finally{setBusy(null);}};
 const open=async(a:CreativeAsset)=>{if(opening)return;setOpening(true);try{const {data,error}=await supabase.storage.from(CREATIVE_BUCKET).createSignedUrl(a.storage_path,900);if(error||!data?.signedUrl)throw Error("Arquivo indisponível");setPreview({asset:a,url:data.signedUrl});}catch{notifyAdmin("Não foi possível visualizar o criativo.","error");}finally{setOpening(false);}};
 if(!allowed)return null;
 return <AdminDialog open title={contentId?"Criativos do conteúdo":"Criativos da campanha"} description={contentId?contentTitle+" · "+campaignName:campaignName} onClose={()=>{if(!busy)onClose();}} className="max-w-4xl" footer={<div className="flex justify-end"><BtnSecondary disabled={!!busy} onClick={onClose}>Fechar</BtnSecondary></div>}>
 {preview?<div className="space-y-3"><BtnSecondary onClick={()=>setPreview(null)}><ArrowLeft size={15}/> Voltar</BtnSecondary><p className="font-semibold">{preview.asset.title}</p>{preview.asset.mime_type.startsWith("image/")?<img src={preview.url} alt={preview.asset.title} className="mx-auto max-h-[50vh] max-w-full object-contain"/>:preview.asset.mime_type.startsWith("video/")?<video src={preview.url} controls preload="metadata" className="mx-auto max-h-[50vh] max-w-full"/>:<a href={preview.url} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">Abrir PDF</a>}</div>:<div className="space-y-3"><AdminSubsectionTabs value={tab} items={[{id:"linked",label:"Vinculados",Icon:Link2},{id:"library",label:contentId?"Da campanha":"Biblioteca",Icon:Images,disabled:!writable}]} onChange={setTab} ariaLabel={contentId?"Criativos do conteúdo":"Criativos da campanha"}/><AdminSearchTextField label="Criativo" value={search} onChange={setSearch} placeholder="Buscar pelo título"/>
 {q.isError?<div className="space-y-2"><p className="text-xs text-destructive">Não foi possível consultar os criativos.</p><BtnSecondary onClick={()=>void q.refetch()}>Tentar novamente</BtnSecondary></div>:<AdminProgressiveTable {...q.progressive} fadeBottom countLabel="criativos" pending={q.isPending} pendingText="Consultando criativos..." className="!border-0 !bg-transparent !shadow-none">
 {!q.data?.items.length?<AdminSectionEmpty>{tab==="linked"?"Nenhum criativo vinculado.":contentId?"Nenhum criativo disponível nesta campanha. Vincule materiais à campanha primeiro.":"Nenhum criativo disponível."}</AdminSectionEmpty>:<div className="grid grid-cols-2 gap-3 pt-3 sm:grid-cols-3 lg:grid-cols-4">{q.data.items.map(a=><article key={a.id} className="min-w-0 overflow-hidden rounded-lg border border-border bg-card"><CreativeThumbnail asset={a} onOpen={()=>void open(a)}/><div className="space-y-2 border-t border-border p-2.5"><p className="truncate text-xs font-semibold" title={a.title}>{a.title}</p><p className="text-[11px] text-muted-foreground">{creativeType(a.mime_type)}{a.archived?" · Arquivado":""}{a.linked?" · Vinculado":""}</p>{writable&&<AdminButton variant={a.linked?"secondary":"tertiary"} size="sm" loading={busy===a.id} disabled={!!busy||(!a.linked&&a.archived)} onClick={()=>void mutate(a)} className="w-full">{a.linked?<Unlink size={14}/>:<Link2 size={14}/>} {a.linked?"Desvincular":"Vincular"}</AdminButton>}</div></article>)}</div>}
 </AdminProgressiveTable>}</div>}
 </AdminDialog>;
}
