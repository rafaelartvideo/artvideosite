import {useState,useRef} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {OrderImageThumb,OrderImageLightbox,type OrderImage} from "@/features/orders/presentation/OrderImages";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {prepareEvidencePhoto,uploadEvidence,evidenceUrls} from "../infrastructure/logistics-evidence.repository";
import {supabase} from "@/lib/supabase";
import type {LogisticsJob} from "../infrastructure/logistics-jobs.repository";
type OrderEquipment={id:string;customer:{full_name:string|null;trade_name:string|null;legal_name:string|null}|null;model:string|null;equipment_type:{name:string}|null;equipment_brand:{name:string}|null;equipment_model:{name:string}|null;customer_equipment:{equipment_type_name:string|null;equipment_brand_name:string|null;equipment_model_name:string|null}|null};
type MediaLink={id:string;service_order_id:string;media_id:string;sort_order:number;media:{id:string;file_name:string;bucket_id:string|null;storage_path:string}|null};
type JobEquipment={customerName?:string;type:string;brand:string;model:string;image?:OrderImage};
export function useLogisticsEquipment(org:string,jobs:LogisticsJob[]){
 const jobIds=[...new Set(jobs.map(j=>j.id))].sort();
 const ids=[...new Set(jobs.flatMap(j=>j.order_id?[j.order_id]:[]))].sort();
 return useQuery({queryKey:["logistics-equipment-details",org,ids,jobIds],enabled:jobIds.length>0,staleTime:60000,gcTime:180000,retry:false,queryFn:async()=>{
  const rows:Record<string,JobEquipment>={};
  for(let i=0;i<ids.length;i+=50){
   const batch=ids.slice(i,i+50);
   const orders=await supabase.from("service_orders").select("id,model,customer:customers(full_name,trade_name,legal_name),equipment_type:equipment_types(name),equipment_brand:equipment_brands(name),equipment_model:equipment_models(name),customer_equipment:customer_equipments(equipment_type_name,equipment_brand_name,equipment_model_name)").eq("organization_id",org).in("id",batch);
   if(orders.error)throw orders.error;
   const allowed=(orders.data??[]) as unknown as OrderEquipment[];
   if(!allowed.length)continue;
   const media=await supabase.from("service_order_media").select("id,service_order_id,media_id,sort_order,media:media(id,file_name,bucket_id,storage_path)").in("service_order_id",allowed.map(o=>o.id)).gte("sort_order",500).lt("sort_order",1000).order("sort_order").limit(500);
   for(const o of allowed){const image=((media.data??[]) as unknown as MediaLink[]).find(m=>m.service_order_id===o.id&&m.media?.storage_path);rows[o.id]={customerName:o.customer?.full_name||o.customer?.trade_name||o.customer?.legal_name||undefined,type:o.customer_equipment?.equipment_type_name||o.equipment_type?.name||"",brand:o.customer_equipment?.equipment_brand_name||o.equipment_brand?.name||"",model:o.customer_equipment?.equipment_model_name||o.equipment_model?.name||o.model||"",image:image?{key:image.id,mediaId:image.media_id,media:image.media,name:image.media?.file_name??"Foto da etiqueta",kind:"label"}:undefined};}
  }
  const labels=await supabase.rpc("list_logistics_label_photos",{p_org:org,p_jobs:jobIds.slice(0,201)});
  if(!labels.error){const items=(labels.data??[]) as {job_id:string;path:string}[];const urls=await evidenceUrls(items.map(x=>x.path)).catch(()=>({} as Record<string,string>));for(const item of items){const url=urls[item.path];if(url)rows["job:"+item.job_id]={type:"",brand:"",model:"",image:{key:item.path,attribution:{actorId:item.path.split("/")[2]},name:"Foto da etiqueta.jpg",url,kind:"label",storageImage:{bucket:"logistics-evidence",path:item.path}}};}}
  return rows;
 }});
}
export function LogisticsEquipmentDetails({org,job,details,compact=false,stacked=false}:{org:string;job:LogisticsJob;details?:Record<string,JobEquipment>;compact?:boolean;stacked?:boolean}){
 const [preview,setPreview]=useState<OrderImage|null>(null);
 const record=job.order_id?details?.[job.order_id]:undefined;
 const image=details?.["job:"+job.id]?.image??record?.image;
 const file=useRef<HTMLInputElement>(null);const qc=useQueryClient();const [busy,setBusy]=useState(false);
 const canUpload=["requested","assigned","loaded","arrived"].includes(job.status);
 const add=async(f:File)=>{if(busy)return;setBusy(true);try{await uploadEvidence(org,job.id,"label",await prepareEvidencePhoto(f));notifyAdmin("Foto da etiqueta registrada.","success");await qc.invalidateQueries({queryKey:["logistics-equipment-details",org]});await qc.invalidateQueries({queryKey:["logistics-evidence",org,job.id]});}catch{notifyAdmin("Não foi possível registrar a etiqueta. Confira as permissões e a etapa da operação.","error");}finally{setBusy(false);if(file.current)file.current.value="";}};
 const parts=(job.pickup_equipment??"").split(" · ");
 const type=record?.type||parts[0]||"",brand=record?.brand||parts[1]||"",model=record?.model||parts.slice(2).join(" · ");
 return <div className={"flex min-w-0 gap-3 "+(stacked?"flex-col items-stretch":compact?"items-start":"items-start rounded-lg border border-border p-2")}>
 <div className="grid min-w-0 flex-1 grid-cols-3 gap-x-2 gap-y-1 text-xs"><div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Equipamento</p><strong className="break-words">{type||"Não informado"}</strong></div><div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Marca</p><span className="break-words font-medium">{brand||"—"}</span></div><div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Modelo</p><span className="break-words font-medium">{model||"—"}</span></div></div>
 {image?<div className={stacked?"w-fit shrink-0":"shrink-0"}><OrderImageThumb image={image} onView={()=>setPreview(image)}/><p className="text-center text-[10px] text-muted-foreground">Etiqueta</p></div>:<div className="self-center space-y-1"><p className="text-[10px] text-muted-foreground">Sem foto da etiqueta</p>{canUpload&&<><input ref={file} type="file" accept="image/*" className="sr-only" aria-label="Foto da etiqueta" onChange={e=>{const f=e.target.files?.[0];if(f)void add(f);}}/><AdminButton size="sm" variant="secondary" loading={busy} disabled={busy} onClick={()=>file.current?.click()}>Adicionar etiqueta</AdminButton></>}</div>}{preview&&<OrderImageLightbox image={preview} onClose={()=>setPreview(null)}/>}</div>;
}

