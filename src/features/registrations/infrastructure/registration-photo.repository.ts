import { supabase } from "@/lib/supabase";
import { prepareImageForUpload, extensionForUploadFile } from "@/shared/application/upload-file-optimizer";

const BUCKET="registration-photos";
export async function readRegistrationPhoto(org:string,entityId:string){
  const {data,error}=await supabase.from("registration_photos").select("storage_path").eq("organization_id",org).eq("entity_id",entityId).maybeSingle();
  if(error)throw error;
  if(!data?.storage_path)return null;
  const {data:signed,error:signError}=await supabase.storage.from(BUCKET).createSignedUrl(data.storage_path,3600);
  if(signError)throw signError;
  return signed?.signedUrl??null;
}
/** Fetch existing private photos in bounded batches, never query WhatsApp or an external engine. */
export async function listRegistrationPhotoUrls(org:string,entityIds:string[]):Promise<Record<string,string>>{
  const ids=[...new Set(entityIds)];
  if(!org||!ids.length)return {};
  if(ids.length>50)throw Error("Lote de fotos excede 50 cadastros.");
  const {data,error}=await supabase.from("registration_photos").select("entity_id,storage_path").eq("organization_id",org).in("entity_id",ids);
  if(error)throw error;
  const rows=(data||[]).filter(row=>row.storage_path&&row.storage_path.startsWith(org+"/"+row.entity_id+"/"));
  if(!rows.length)return {};
  const {data:signed,error:signError}=await supabase.storage.from(BUCKET).createSignedUrls(rows.map(row=>row.storage_path),3600);
  if(signError)throw signError;
  const urls=new Map((signed||[]).filter(row=>row.path&&row.signedUrl&&!row.error).map(row=>[row.path,row.signedUrl]));
  return Object.fromEntries(rows.flatMap(row=>{const url=urls.get(row.storage_path);return url?[[row.entity_id,url]]:[];}));
}

/** Prefer a photo explicitly saved to the registration, then use the private inbox cache. */
export async function listCustomerPhotoUrls(org:string,ids:string[]):Promise<Record<string,string>>{
  const manual=await listRegistrationPhotoUrls(org,ids).catch(()=>({} as Record<string,string>));
  const missing=ids.filter(id=>!manual[id]);
  if(!missing.length)return manual;
  const {data,error}=await supabase.functions.invoke<{success:boolean;photos:Record<string,string>}>("union-crm-customer-avatars",{body:{organization_id:org,entity_ids:missing}});
  if(error||!data?.success)return manual;
  return {...data.photos,...manual};
}

export async function saveRegistrationPhoto(org:string,entityId:string,file:File){
  const prepared=await prepareImageForUpload(file,"catalog-image");
  if(!["image/jpeg","image/png","image/webp"].includes(prepared.type)||prepared.size>5*1024*1024||!prepared.size)throw Error("Selecione uma imagem JPG, PNG ou WebP de até 5 MB.");
  const path=org+"/"+entityId+"/"+crypto.randomUUID()+"."+extensionForUploadFile(prepared);
  const uploaded=await supabase.storage.from(BUCKET).upload(path,prepared,{contentType:prepared.type,upsert:false});
  if(uploaded.error)throw uploaded.error;
  const saved=await supabase.from("registration_photos").upsert({organization_id:org,entity_id:entityId,storage_path:path},{onConflict:"entity_id"});
  if(saved.error){await supabase.storage.from(BUCKET).remove([path]);throw saved.error;}
}
