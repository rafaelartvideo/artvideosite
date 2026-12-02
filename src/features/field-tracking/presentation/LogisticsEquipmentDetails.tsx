import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {OrderImageThumb,OrderImageLightbox,type OrderImage} from "@/features/orders/presentation/OrderImages";
import {supabase} from "@/lib/supabase";
import type {LogisticsJob} from "../infrastructure/logistics-jobs.repository";
type OrderEquipment={id:string;model:string|null;equipment_type:{name:string}|null;equipment_brand:{name:string}|null;equipment_model:{name:string}|null;customer_equipment:{equipment_type_name:string|null;equipment_brand_name:string|null;equipment_model_name:string|null}|null};
type MediaLink={id:string;service_order_id:string;media_id:string;sort_order:number;media:{id:string;file_name:string;bucket_id:string|null;storage_path:string}|null};
type JobEquipment={type:string;brand:string;model:string;image?:OrderImage};
export function useLogisticsEquipment(org:string,jobs:LogisticsJob[]){
 const ids=[...new Set(jobs.flatMap(j=>j.order_id?[j.order_id]:[]))].sort();
 return useQuery({queryKey:["logistics-equipment-details",org,ids],enabled:ids.length>0,staleTime:60000,retry:false,queryFn:async()=>{
  const rows:Record<string,JobEquipment>={};
  for(let i=0;i<ids.length;i+=50){
   const batch=ids.slice(i,i+50);
   const orders=await supabase.from("service_orders").select("id,model,equipment_type:equipment_types(name),equipment_brand:equipment_brands(name),equipment_model:equipment_models(name),customer_equipment:customer_equipments(equipment_type_name,equipment_brand_name,equipment_model_name)").eq("organization_id",org).in("id",batch);
   if(orders.error)throw orders.error;
   const allowed=(orders.data??[]) as unknown as OrderEquipment[];
   if(!allowed.length)continue;
   const media=await supabase.from("service_order_media").select("id,service_order_id,media_id,sort_order,media:media(id,file_name,bucket_id,storage_path)").in("service_order_id",allowed.map(o=>o.id)).gte("sort_order",500).lt("sort_order",1000).order("sort_order").limit(500);
   for(const o of allowed){const image=((media.data??[]) as unknown as MediaLink[]).find(m=>m.service_order_id===o.id&&m.media?.storage_path);rows[o.id]={type:o.customer_equipment?.equipment_type_name||o.equipment_type?.name||"",brand:o.customer_equipment?.equipment_brand_name||o.equipment_brand?.name||"",model:o.customer_equipment?.equipment_model_name||o.equipment_model?.name||o.model||"",image:image?{key:image.id,mediaId:image.media_id,media:image.media,name:image.media?.file_name??"Foto da etiqueta",kind:"label"}:undefined};}
  }
  return rows;
 }});
}
export function LogisticsEquipmentDetails({job,details,compact=false}:{job:LogisticsJob;details?:Record<string,JobEquipment>;compact?:boolean}){
 const [preview,setPreview]=useState<OrderImage|null>(null);
 const record=job.order_id?details?.[job.order_id]:undefined;
 const parts=(job.pickup_equipment??"").split(" · ");
 const type=record?.type||parts[0]||"",brand=record?.brand||parts[1]||"",model=record?.model||parts.slice(2).join(" · ");
 return <div className={"flex min-w-0 items-start gap-3 "+(compact?"":"rounded-lg border border-border p-2")}>
 <div className="min-w-0 flex-1 space-y-1 text-xs"><p><span className="text-muted-foreground">Equipamento: </span><strong>{type||"Não informado"}</strong></p><p><span className="text-muted-foreground">Marca: </span>{brand||"—"}</p><p><span className="text-muted-foreground">Modelo: </span>{model||"—"}</p></div>
 {record?.image?<div className="shrink-0"><OrderImageThumb image={record.image} onView={()=>setPreview(record.image!)}/><p className="text-center text-[10px] text-muted-foreground">Etiqueta</p></div>:<span className="self-center text-[10px] text-muted-foreground">Sem foto da etiqueta</span>}{preview&&<OrderImageLightbox image={preview} onClose={()=>setPreview(null)}/>}</div>;
}
