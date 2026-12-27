import { supabase } from "@/lib/supabase";

export type UniOrderPhoto={id:string;name:string;url:string};
/** Fotos da OS que o próprio usuário já pode ver (RLS). Vídeos e documentos ficam de fora. */
export async function listUniOrderPhotos(organizationId:string,orderId:string):Promise<UniOrderPhoto[]>{
 const {data,error}=await supabase.from("service_order_media").select("id,sort_order,media:media(file_name,mime_type,bucket_id,storage_path)")
  .eq("organization_id",organizationId).eq("service_order_id",orderId).order("sort_order").limit(40);
 if(error)throw Error("Não foi possível carregar as fotos da OS.");
 const rows=(data||[]).map((row:any)=>({id:String(row.id),media:row.media})).filter(row=>row.media?.bucket_id==="service-images"&&String(row.media.mime_type||"").startsWith("image/")).slice(0,24);
 if(!rows.length)return [];
 const {data:signed,error:signError}=await supabase.storage.from("service-images").createSignedUrls(rows.map(row=>row.media.storage_path),600);
 if(signError)throw Error("Não foi possível abrir as fotos da OS.");
 return rows.flatMap((row,i)=>signed?.[i]?.signedUrl?[{id:row.id,name:String(row.media.file_name||"Foto"),url:signed[i].signedUrl}]:[]);
}
