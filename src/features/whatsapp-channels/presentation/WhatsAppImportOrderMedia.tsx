import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ChevronLeft, ChevronRight, LoaderCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { assertFileContentMatches } from "@/shared/application/file-content-check";
import { uploadOrderImage } from "@/features/orders/infrastructure/order-images.repository";
import { attachOrderSituationDocument, listAttachmentTypes } from "@/features/orders/infrastructure/order-documents.repository";
import { insertServiceOrderMedia } from "@/features/orders/infrastructure/orders.repository";
import { EQUIPMENT_LABEL_SORT_BASE, SOLUTION_IMAGE_SORT_BASE, MAX_ORDER_VIDEOS, isOrderVideoMimeType } from "@/features/orders/domain/order-image";
import { getWhatsAppDocument } from "../application/private-media-access";
import { operateUnionWhatsAppInbox, type UnionWhatsAppMessage } from "../infrastructure/union-whatsapp-inbox.repository";

type Target = { id:string; os_number:string; cancelled_at:string|null; return_root_id:string|null };
type Destination = "equipment" | "label" | "document";

/** Resolve a fresh, unambiguous customer through the permission-checked WhatsApp API;
 * the OS list itself is scoped by tenant and the caller's existing RLS. */
export function useWhatsAppImportTargets(org:string, conversation:string, sourceOrderId:string|undefined, enabled:boolean) {
  return useQuery({
    queryKey:["whatsapp","import-targets",org,conversation,sourceOrderId||null],
    enabled:Boolean(enabled&&org&&conversation), staleTime:30_000, retry:false,
    queryFn:async():Promise<Target[]>=>{
      let query=supabase.from("service_orders").select("id,os_number,cancelled_at,return_root_id")
        .eq("organization_id",org).is("cancelled_at",null);
      if(sourceOrderId) query=query.eq("id",sourceOrderId);
      else {
        const match=await operateUnionWhatsAppInbox(org,conversation,"customer_match");
        if(match.ambiguous || !match.customer?.id)return [];
        query=query.eq("customer_id",match.customer.id);
      }
      const {data,error}=await query.order("created_at",{ascending:false});
      if(error)throw error;
      return (data||[]) as unknown as Target[];
    }
  });
}

export function WhatsAppImportOrderMedia({message,organizationId,conversationId,sourceOrderId,targets,isCurrent}:
  {message:UnionWhatsAppMessage;organizationId:string;conversationId:string;sourceOrderId?:string;targets:Target[];isCurrent:()=>boolean}) {
  const [open,setOpen]=useState(false);
  const [target,setTarget]=useState<Target|null>(null);
  const [documents,setDocuments]=useState(false);
  const [busy,setBusy]=useState(false);
  const gate=useRef(false);
  const client=useQueryClient();
  const types=useQuery({queryKey:["whatsapp","import-attachment-types",organizationId],
    enabled:open&&documents,queryFn:async()=>{const {data,error}=await listAttachmentTypes(true,organizationId);if(error)throw error;return data||[];}});
  const chooseTarget=target||(targets.length===1?targets[0]:null);
  const eligible=message.direction==="incoming"&&!message.read_only&&message.media_available!==false
    &&message.organization_id===organizationId&&message.conversation_id===conversationId
    &&["image","video"].includes(message.message_type)&&targets.length>0;
  if(!eligible)return null;
  const setMenu=(next:boolean)=>{if(gate.current)return;setOpen(next);setTarget(null);setDocuments(false);};
  const save=async(destination:Destination,attachmentTypeId?:string)=>{
    const order=chooseTarget;
    if(!order||gate.current||!isCurrent()||!targets.some(item=>item.id===order.id))return;
    gate.current=true;setBusy(true);
    try{
      // Reconfirm existence/tenant before upload. Existing storage and insert policies
      // independently validate the caller's right to modify this particular order.
      const {data:current,error:orderError}=await supabase.from("service_orders").select("id,customer_id,cancelled_at,return_root_id")
        .eq("organization_id",organizationId).eq("id",order.id).maybeSingle();
      if(orderError)throw orderError;
      if(!current||current.cancelled_at||(!isCurrent()))throw Error("A OS ou a conversa não está mais disponível.");
      if(sourceOrderId){
        if(order.id!==sourceOrderId)throw Error("A OS selecionada não corresponde à conversa.");
      }else{
        const match=await operateUnionWhatsAppInbox(organizationId,conversationId,"customer_match");
        if(match.ambiguous||!match.customer?.id||match.customer.id!==current.customer_id)throw Error("O vínculo com o cliente mudou. Abra a conversa novamente.");
      }
      if(destination!=="document"&&current.return_root_id)throw Error("Use os documentos da OS de retorno.");
      const {blob,name}=await getWhatsAppDocument(organizationId,conversationId,message.id,message.media_name,message.media_mime);
      if(!isCurrent())throw Error("A conversa mudou. Abra a mensagem novamente.");
      const mime=String(message.media_mime||blob.type).split(";")[0].toLowerCase();
      if(message.message_type==="image"&&!mime.startsWith("image/")||message.message_type==="video"&&!isOrderVideoMimeType(mime))throw Error("Formato de mídia não permitido na OS.");
      const file=new File([blob],name,{type:mime});
      await assertFileContentMatches(file);
      if(!isCurrent())throw Error("A conversa mudou. Abra a mensagem novamente.");
      if(destination==="document"){
        if(!attachmentTypeId)throw Error("Escolha o tipo de anexo.");
        await attachOrderSituationDocument({organizationId,serviceOrderId:order.id,attachmentTypeId,file});
      }else{
        const {data:links,error}=await supabase.from("service_order_media").select("sort_order,media:media(mime_type)")
          .eq("organization_id",organizationId).eq("service_order_id",order.id);
        if(error)throw error;
        const base=destination==="label"?EQUIPMENT_LABEL_SORT_BASE:0;
        const limit=destination==="label"?SOLUTION_IMAGE_SORT_BASE:EQUIPMENT_LABEL_SORT_BASE;
        const existing=(links||[]).filter(item=>item.sort_order>=base&&item.sort_order<limit);
        if(destination==="label"&&message.message_type==="video")throw Error("A etiqueta aceita somente foto.");
        if(message.message_type==="video"&&(links||[]).filter(item=>isOrderVideoMimeType((item.media as any)?.mime_type)).length>=MAX_ORDER_VIDEOS)
          throw Error("A OS atingiu o limite de vídeos.");
        const sort=Math.max(base-1,...existing.map(item=>item.sort_order))+1;
        if(sort>=limit)throw Error("A seção atingiu o limite de registros.");
        if(!isCurrent())throw Error("A conversa mudou. Abra a mensagem novamente.");
        const mediaId=await uploadOrderImage(file,organizationId,destination,order.id);
        const {error:insertError}=await insertServiceOrderMedia(order.id,mediaId,sort);
        if(insertError)throw insertError;
      }
      void client.invalidateQueries({queryKey:[...queryKeys.orders.detail(order.id),organizationId]});
      void client.invalidateQueries({queryKey:["orders",organizationId,order.id,"situation-documents"]});
      void client.invalidateQueries({queryKey:["orders",organizationId,order.id,"situation-documents-count"]});
      notifyAdmin("Mídia importada para a OS "+order.os_number+".","success");
      setOpen(false);setTarget(null);setDocuments(false);
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível importar a mídia."),"error");}
    finally{gate.current=false;setBusy(false);}
  };
  const menuClass="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold hover:bg-muted disabled:opacity-40";
  return <Popover open={open} onOpenChange={setMenu}>
    <PopoverTrigger asChild><button type="button" aria-label="Importar mídia para OS" title="Importar para OS" className="inline-flex min-h-6 items-center gap-1 rounded px-1 text-[10px] font-semibold text-primary hover:underline"><ArrowDownToLine size={13}/> Importar</button></PopoverTrigger>
    <PopoverContent align="end" side="top" className="!z-[260] w-[min(18rem,calc(100vw-2rem))] p-2">
      <div className="max-h-[min(50dvh,320px)] overflow-y-auto overscroll-contain">
        <div className="flex items-center gap-1 px-2 py-2 text-xs font-bold">
          {(documents||target)&&<button type="button" aria-label="Voltar" disabled={busy} onClick={()=>documents?setDocuments(false):setTarget(null)}><ChevronLeft size={17}/></button>}
          {chooseTarget?"OS "+chooseTarget.os_number:"Selecione a OS"}
          {busy&&<LoaderCircle size={14} className="ml-auto animate-spin"/>}
        </div>
        {!chooseTarget?targets.map(item=><button key={item.id} type="button" className={menuClass} onClick={()=>setTarget(item)}>OS {item.os_number}<ChevronRight size={14}/></button>)
          :documents?types.isPending?<p className="p-2 text-xs">Carregando tipos...</p>:types.isError?<button type="button" className={menuClass} onClick={()=>void types.refetch()}>Tentar novamente</button>:types.data?.length?types.data.map(type=><button key={type.id} type="button" disabled={busy} className={menuClass} onClick={()=>void save("document",type.id)}>{type.name}</button>):<p className="p-2 text-xs">Nenhum tipo de anexo disponível.</p>
          :<>
            {!chooseTarget.return_root_id&&<button type="button" disabled={busy} className={menuClass} onClick={()=>void save("equipment")}>Registros do sintoma</button>}
            {!chooseTarget.return_root_id&&message.message_type==="image"&&<button type="button" disabled={busy} className={menuClass} onClick={()=>void save("label")}>Foto da etiqueta</button>}
            <button type="button" disabled={busy} className={menuClass} onClick={()=>setDocuments(true)}>Anexar documento / evidência<ChevronRight size={14}/></button>
          </>}
      </div>
    </PopoverContent>
  </Popover>;
}
