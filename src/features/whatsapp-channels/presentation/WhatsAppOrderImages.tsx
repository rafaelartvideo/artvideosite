import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Image as ImageIcon, LoaderCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { orderImageKindFromSortOrder, type OrderImageKind } from "@/features/orders/domain/order-image";
import { getOrderChecklist } from "@/features/checklists/infrastructure/checklists.repository";
import { listServiceOrderSolutionAttempts } from "@/features/orders/infrastructure/order-solution-history.repository";
import { readCrmMediaRotations, rotatedThumbnailStyle, useCrmMediaRotation } from "@/shared/application/useCrmImageRotation";
import { detectOrderPhotoMime } from "../domain/order-photo-mime";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { operateUnionWhatsAppInbox } from "../infrastructure/union-whatsapp-inbox.repository";
import { UnionWhatsAppMediaViewer } from "./UnionWhatsAppMediaViewer";

type OrderChoice = {id:string;os_number:string;model?:string|null};
type Media = {id:string;file_name?:string|null;bucket_id?:string|null;storage_path?:string|null;mime_type?:string|null};
export type OrderImageOption = {id:string;name:string;category:string;url:string;degrees:number;kind?:"image"|"video"};
const MAX_WHATSAPP_VIDEO_BYTES=25*1024*1024;
const isMp4Video=(media:Media)=>(media.mime_type||"").toLowerCase()==="video/mp4"||(!media.mime_type&&/\.mp4$/i.test(media.file_name||media.storage_path||""));

async function loadOrderImages(org:string, orderId:string) {
  const {data:order,error:orderError}=await supabase.from("service_orders").select("id").eq("organization_id",org).eq("id",orderId).maybeSingle();
  if(orderError)throw orderError;
  if(!order)throw Error("OS indisponível nesta empresa.");
  const mediaSelect="media:media(id,file_name,bucket_id,storage_path,mime_type)";
  const rows=async (table:string, scoped:boolean, withSortOrder=false)=>{
    let query=(supabase as any).from(table).select("media_id,"+(withSortOrder?"sort_order,":"")+mediaSelect).eq("service_order_id",orderId);
    if(scoped)query=query.eq("organization_id",org);
    const {data,error}=await query;
    if(error)throw error;
    return (data||[]) as Array<{media:Media|Media[]|null;sort_order?:number|null}>;
  };
  const sources=await Promise.allSettled([
    rows("service_order_media",false,true),
    rows("service_order_situation_media",true),
    rows("service_order_quote_photos",true),
    getOrderChecklist(orderId),
    listServiceOrderSolutionAttempts(org,orderId),
  ] as const);
  const found=new Map<string,{media:Media;category:string;video?:boolean}>();
  const add=(raw:Media|Media[]|null|undefined,category:string)=>{
    const media=Array.isArray(raw)?raw[0]:raw;
    if(!media?.id||media.bucket_id!=="service-images"||!media.storage_path)return;
    const mime=media.mime_type?.toLowerCase()||"";
    // Vídeos MP4 da OS também podem seguir pelo WhatsApp (limite de 25 MB conferido ao anexar).
    if(isMp4Video(media)){if(!found.has(media.id))found.set(media.id,{media,category:"Vídeo · "+category,video:true});return;}
    if(!mime.startsWith("image/") && !((!mime || mime==="application/octet-stream" || mime==="binary/octet-stream") && /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i.test(media.file_name||media.storage_path)))return;
    if(!found.has(media.id))found.set(media.id,{media,category});
  };
  const imageLabels:Record<OrderImageKind,string>={equipment:"Registros do sintoma",label:"Foto da etiqueta",solution:"Foto da solução"};
  if(sources[0].status==="fulfilled")sources[0].value.forEach(row=>add(row.media,imageLabels[orderImageKindFromSortOrder(row.sort_order)]));
  if(sources[1].status==="fulfilled")sources[1].value.forEach(row=>add(row.media,"Anexo / evidência"));
  if(sources[2].status==="fulfilled")sources[2].value.forEach(row=>add(row.media,"Orçamento"));
  if(sources[3].status==="fulfilled")sources[3].value?.stages.forEach(stage=>stage.items.forEach(item=>item.media?.forEach(row=>add(row.media,"Checklist"))));
  if(sources[4].status==="fulfilled")sources[4].value.forEach(attempt=>attempt.media?.forEach(row=>add(row.media,"Histórico de solução")));
  const incomplete=sources.some(source=>source.status==="rejected");
  const entries=[...found.values()];
  if(!entries.length)return {images:[] as OrderImageOption[],incomplete};
  const [signed,rotations]=await Promise.all([
    supabase.storage.from("service-images").createSignedUrls(entries.map(({media})=>media.storage_path!),3600),
    readCrmMediaRotations(org,entries.map(({media})=>media.id)).catch(()=>({} as Record<string,number>)),
  ]);
  if(signed.error)throw signed.error;
  const urls=new Map((signed.data||[]).filter(link=>link.signedUrl).map(link=>[link.path,link.signedUrl] as const));
  const images=entries.flatMap(({media,category,video})=>{
    const url=urls.get(media.storage_path!);
    return url?[{id:media.id,name:media.file_name||(video?"Vídeo da OS":"Imagem da OS"),category,url,degrees:video?0:rotations[media.id]||0,kind:video?"video" as const:"image" as const}]:[];
  });
  return {images,incomplete:incomplete||images.length!==entries.length};
}

export async function prepareWhatsAppOrderImage(image:OrderImageOption):Promise<File>{
  if(image.kind==="video"){
    const response=await fetch(image.url,{credentials:"omit"});
    if(!response.ok)throw Error("Não foi possível acessar o vídeo da OS.");
    const blob=await response.blob();
    if(!blob.size)throw Error("Vídeo vazio.");
    if(blob.size>MAX_WHATSAPP_VIDEO_BYTES)throw Error("O WhatsApp aceita vídeos de até 25 MB. Este vídeo é maior que o limite.");
    return new File([blob],/\.mp4$/i.test(image.name)?image.name:image.name.replace(/\.[^.]+$/,"")+".mp4",{type:"video/mp4"});
  }
  const response=await fetch(image.url,{credentials:"omit"});
  if(!response.ok)throw Error("Não foi possível acessar a imagem da OS.");
  const blob=await response.blob();
  if(!blob.size||blob.size>25*1024*1024)throw Error("Imagem vazia ou superior a 25 MB.");
  const type=detectOrderPhotoMime(new Uint8Array(await blob.slice(0,128).arrayBuffer()));
  if(!type)throw Error("O arquivo não contém uma imagem válida.");
  // Signed storage URLs may return application/octet-stream for a valid WebP.
  // Decode the verified bytes and export a normal WhatsApp photo, never a sticker.
  const source=new Blob([blob],{type});
  const url=URL.createObjectURL(source);
  try{
    const photo=new Image();photo.src=url;
    try{await photo.decode();}catch{throw Error("Não foi possível abrir esta imagem. O formato pode não ser suportado pelo navegador.");}
    if(!photo.naturalWidth||!photo.naturalHeight)throw Error("Imagem sem dimensões válidas.");
    const scale=Math.min(1,2560/Math.max(photo.naturalWidth,photo.naturalHeight));
    const w=Math.max(1,Math.round(photo.naturalWidth*scale));
    const h=Math.max(1,Math.round(photo.naturalHeight*scale));
    const rotation=((Math.round(image.degrees/90)*90)%360+360)%360;
    const canvas=document.createElement("canvas");
    const swapped=rotation===90||rotation===270;
    canvas.width=swapped?h:w;canvas.height=swapped?w:h;
    const ctx=canvas.getContext("2d");
    if(!ctx)throw Error("Não foi possível converter a foto.");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.rotate(rotation*Math.PI/180);
    ctx.drawImage(photo,-w/2,-h/2,w,h);
    const jpeg=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/jpeg",0.9));
    if(!jpeg||jpeg.type!=="image/jpeg"||!jpeg.size)throw Error("Não foi possível converter a foto para JPEG.");
    return new File([jpeg],image.name.replace(/\.[^.]+$/,"")+".jpg",{type:"image/jpeg"});
  }finally{URL.revokeObjectURL(url);}
}

function ImageViewer({image,onClose,onRotation}:{image:OrderImageOption;onClose:()=>void;onRotation:(degrees:number)=>void}){
  const rotation=useCrmMediaRotation(image.id);
  return <UnionWhatsAppMediaViewer url={image.url} name={image.name} type={image.kind==="video"?"video":"image"} onClose={onClose}
    initialRotation={rotation.degrees||image.degrees}
    onSaveRotation={rotation.canSave?async degrees=>{await rotation.save(degrees);onRotation(degrees);}:undefined}/>;
}

function OrderGallery({org,orderId,busy,onPick}:{org:string;orderId:string;busy:boolean;onPick:(image:OrderImageOption)=>void}){
  const [viewer,setViewer]=useState<OrderImageOption|null>(null);
  const [rotations,setRotations]=useState<Record<string,number>>({});
  const query=useQuery({queryKey:["whatsapp-order-images",org,orderId],queryFn:()=>loadOrderImages(org,orderId),staleTime:60_000,retry:false});
  if(query.isPending)return <div role="status" className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground"><LoaderCircle size={15} className="animate-spin"/> Carregando imagens...</div>;
  if(query.isError)return <div className="space-y-2 p-2 text-xs"><p role="alert" className="text-destructive">{systemErrorMessage(query.error,"Não foi possível consultar as imagens.")}</p><button type="button" onClick={()=>void query.refetch()} className="text-primary underline">Tentar novamente</button></div>;
  return <div className="space-y-1">
    {query.data.incomplete&&<p role="alert" className="px-2 py-1 text-xs text-muted-foreground">Algumas imagens não puderam ser consultadas. <button type="button" onClick={()=>void query.refetch()} className="text-primary underline">Atualizar</button></p>}
    {!query.data.images.length&&<p className="py-4 text-center text-xs text-muted-foreground">Nenhuma imagem ou vídeo disponível nesta OS.</p>}
    {query.data.images.map(original=>{
      const image={...original,degrees:rotations[original.id]??original.degrees};
      return <div key={image.id} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
        <button type="button" title="Visualizar imagem" aria-label={"Visualizar "+image.name} onClick={()=>setViewer(image)}
          className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md border border-border bg-muted [container-type:size]">
          {image.kind==="video"
            ? <video src={image.url} muted playsInline preload="metadata" aria-label={image.name} className="h-full w-full object-cover"/>
            : <img src={image.url} alt={image.name} loading="lazy" style={rotatedThumbnailStyle(image.degrees)} className="object-cover"/>}
        </button>
        <div className="min-w-0 flex-1"><p className="truncate text-xs font-medium" title={image.name}>{image.name}</p><p className="text-[10px] text-muted-foreground">{image.category}</p></div>
        <button type="button" disabled={busy} title={image.kind==="video"?"Anexar vídeo":"Anexar imagem"} aria-label={"Anexar "+image.name} onClick={()=>onPick(image)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border hover:bg-background disabled:opacity-40"><ChevronRight size={17}/></button>
      </div>;
    })}
    {viewer&&<ImageViewer image={viewer} onClose={()=>setViewer(null)} onRotation={degrees=>{setRotations(old=>({...old,[viewer.id]:degrees}));setViewer(old=>old?{...old,degrees}:null);}}/>}
  </div>;
}

export function WhatsAppOrderImages({organizationId,conversationId,orderId,linkedOrderId,busy,onPick}:{organizationId:string;conversationId:string|null;orderId?:string;linkedOrderId?:string|null;busy:boolean;onPick:(image:OrderImageOption)=>void}){
  const [expanded,setExpanded]=useState<string|null>(null);
  const orders=useQuery({
    queryKey:["whatsapp-image-orders",organizationId,conversationId],
    enabled:!orderId&&Boolean(conversationId),retry:false,staleTime:30_000,
    queryFn:async()=>{
      const result=await operateUnionWhatsAppInbox(organizationId,conversationId!,"customer_match");
      const map=new Map<string,OrderChoice>();
      for(const order of [...(result.linked_orders||[]),...(result.crm_orders||[])])map.set(order.id,order);
      return [...map.values()];
    },
  });
  if(orderId)return <OrderGallery key={orderId} org={organizationId} orderId={orderId} busy={busy} onPick={onPick}/>;
  if(orders.isPending)return <div role="status" className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground"><LoaderCircle size={15} className="animate-spin"/> Consultando OS do contato...</div>;
  if(orders.isError)return <div className="space-y-2 p-2 text-xs"><p role="alert" className="text-destructive">Não foi possível consultar as OS do contato.</p><button type="button" className="text-primary underline" onClick={()=>void orders.refetch()}>Tentar novamente</button></div>;
  const choices=orders.data||[];
  const list:OrderChoice[]=linkedOrderId&&!choices.some(order=>order.id===linkedOrderId)?[{id:linkedOrderId,os_number:"Vinculada"},...choices]:choices;
  return <div className="space-y-2">
    {!list.length&&<p className="py-4 text-center text-xs text-muted-foreground">Nenhuma OS vinculada ao contato.</p>}
    {list.map(order=><div key={order.id} className="rounded-md border border-border">
      <button type="button" onClick={()=>setExpanded(old=>old===order.id?null:order.id)} aria-expanded={expanded===order.id}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold hover:bg-muted">
        <ImageIcon size={16}/><span className="min-w-0 flex-1 truncate">OS {order.os_number}{order.model?" · "+order.model:""}</span>
        <ChevronDown size={16} className={expanded===order.id?"rotate-180":""}/>
      </button>
      {expanded===order.id&&<div className="border-t border-border p-1"><OrderGallery org={organizationId} orderId={order.id} busy={busy} onPick={onPick}/></div>}
    </div>)}
  </div>;
}
