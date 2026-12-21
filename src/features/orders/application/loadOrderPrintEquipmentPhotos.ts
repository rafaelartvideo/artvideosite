import type { QueryClient } from "@tanstack/react-query";
import { EQUIPMENT_PRINT_PHOTO_FIELDS } from "@/features/documents/domain/print-field-registry";
import type { PrintOrderContext } from "@/features/documents/domain/order-print-document";
import { resolveMediaStorageUrl } from "@/shared/infrastructure/media.repository";
import { readCrmMediaRotations } from "@/shared/application/useCrmImageRotation";
import { rotatePhotoFile } from "@/shared/application/upload-file-optimizer";
import { isOrderVideoFile, orderImageKindFromSortOrder } from "../domain/order-image";
import { listServiceOrderMedia } from "../infrastructure/orders.repository";

const isPrintableImage=(media:{mime_type?:string|null;file_name?:string|null}) =>
  !isOrderVideoFile({type:media.mime_type,name:media.file_name}) &&
  (/^image\/(jpeg|png|webp)$/i.test(media.mime_type||"") ||
    (!media.mime_type && /\.(jpe?g|png|webp)$/i.test(media.file_name||"")));

function asDataUrl(blob:Blob) {
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Only the selected, persisted photos of this OS; no solution files, videos or placeholders.
 * Embed image data so document delivery does not depend on expiring private storage URLs.
 */
export async function loadOrderPrintEquipmentPhotos(
  order:{id:string;organization_id:string}, fields:ReadonlySet<string>, client?:QueryClient, embed=true,
):Promise<NonNullable<PrintOrderContext["equipmentPhotos"]>> {
  if(!fields.has(EQUIPMENT_PRINT_PHOTO_FIELDS.label) && !fields.has(EQUIPMENT_PRINT_PHOTO_FIELDS.equipment))return [];
  if(!order?.id||!order.organization_id)throw Error("OS sem empresa definida.");
  const {data,error}=await listServiceOrderMedia(order.id);
  if(error)throw error;
  const seen=new Set<string>();
  const rows=(data||[]).flatMap(row=>{
    const kind=orderImageKindFromSortOrder(row.sort_order);
    const media=row.media;
    if(kind==="solution"||!fields.has(EQUIPMENT_PRINT_PHOTO_FIELDS[kind])||!media?.bucket_id||!media.storage_path||!isPrintableImage(media))return [];
    const key=kind+":"+row.media_id;
    if(seen.has(key))return [];
    seen.add(key);
    return [{kind,media,id:row.media_id}];
  }).sort((a,b)=>Number(b.kind==="label")-Number(a.kind==="label"));
  if(!rows.length)return [];
  const rotations=embed?await readCrmMediaRotations(order.organization_id,rows.map(row=>row.id)):{};
  return Promise.all(rows.map(async ({kind,media,id})=>{
    const signedUrl=await resolveMediaStorageUrl(media.bucket_id!,media.storage_path,3600,client);
    // HTML email uses time-limited links, as the existing checklist email does.
    // Email clients often reject inline data URIs and the email endpoint limits HTML size.
    if(!embed)return {id,kind,url:signedUrl};
    const response=await fetch(signedUrl);
    if(!response.ok)throw Error("Não foi possível carregar a foto do equipamento para o documento.");
    const blob=await response.blob();
    if(!/^image\/(jpeg|png|webp)$/i.test(blob.type))throw Error("Formato de foto inválido para impressão.");
    const degrees=rotations[id]||0;
    const image=degrees?await rotatePhotoFile(new File([blob],media.file_name||"foto.jpg",{type:blob.type}),degrees):blob;
    return {id,kind,url:await asDataUrl(image)};
  }));
}
