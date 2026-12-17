import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";
import {OrderImageThumb,OrderImageLightbox,type OrderImage} from "@/features/orders/presentation/OrderImages";
import {evidenceUrls} from "../infrastructure/logistics-evidence.repository";

export function DriverDeliveryLabel({org,jobId}:{org:string;jobId:string}){
 const [preview,setPreview]=useState(false);
 const query=useQuery({queryKey:["driver-delivery-label",org,jobId],staleTime:120000,refetchInterval:180000,refetchIntervalInBackground:false,retry:false,queryFn:async():Promise<OrderImage|null>=>{
  const {data:path,error}=await supabase.rpc("driver_delivery_label_path",{p_org:org,p_job:jobId});
  if(error)throw error;
  if(typeof path==="string"&&path){
   const signed=await supabase.storage.from("service-images").createSignedUrl(path,300);
   if(signed.error||!signed.data?.signedUrl)throw signed.error??Error("Etiqueta indisponível");
   return {key:path,name:"Foto da etiqueta",url:signed.data.signedUrl,kind:"label"};
  }
  const labels=await supabase.rpc("list_logistics_label_photos",{p_org:org,p_jobs:[jobId]});
  if(labels.error)throw labels.error;
  const item=((labels.data??[]) as {job_id:string;path:string}[]).find(x=>x.job_id===jobId);
  if(!item)return null;
  const urls=await evidenceUrls([item.path]);
  if(!urls[item.path])throw Error("Etiqueta indisponível");
  return {key:item.path,name:"Foto da etiqueta",url:urls[item.path],kind:"label"};
 }});
 const image=query.data;
 if(query.isPending)return <p className="text-xs text-muted-foreground" role="status">Consultando etiqueta…</p>;
 if(query.isError)return <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>Não foi possível consultar a etiqueta.</span><button type="button" className="font-semibold text-primary underline" onClick={()=>void query.refetch()}>Tentar novamente</button></div>;
 if(!image)return <p className="text-xs text-muted-foreground">Sem foto da etiqueta cadastrada.</p>;
 return <div className="flex items-center gap-2 border-t border-border pt-2"><div className="shrink-0"><OrderImageThumb image={image} onView={()=>setPreview(true)}/></div><button type="button" className="text-left text-xs font-semibold text-primary" onClick={()=>setPreview(true)}>Foto da etiqueta<span className="block font-normal text-muted-foreground">Toque para ampliar</span></button>{preview&&<OrderImageLightbox image={image} onClose={()=>setPreview(false)}/>}</div>;
}
