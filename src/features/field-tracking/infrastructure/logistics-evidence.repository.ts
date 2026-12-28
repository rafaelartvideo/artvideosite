import {prepareVideoForUpload} from "@/shared/application/upload-file-optimizer";
import {supabase} from "@/lib/supabase";
import {assertFileContentMatches} from "@/shared/application/file-content-check";
const bucket="logistics-evidence";
export type Evidence={path:string;created_at:string;actor_id:string;kind:"photo"|"signature"|"label"|"payment"};
export async function listEvidence(org:string,job:string):Promise<Evidence[]>{
 const {data,error}=await supabase.rpc("list_logistics_evidence",{p_org:org,p_job:job});if(error)throw error;return (data??[]) as Evidence[];
}
export async function evidenceUrl(path:string){
 const {data,error}=await supabase.storage.from(bucket).createSignedUrl(path,300);if(error||!data?.signedUrl)throw error??Error("Evidência indisponível.");return data.signedUrl;
}
export const EVIDENCE_VIDEO_MAX_SECONDS=30;
export const EVIDENCE_VIDEO_MAX_BYTES=50*1024*1024;
const VIDEO_EXT:Record<string,string>={"video/mp4":"mp4","video/quicktime":"mov","video/webm":"webm"};
export const isEvidenceVideoPath=(path:string)=>/\.(mp4|mov|webm)$/i.test(path);
export const isEvidenceVideoFile=(file:{type?:string;name?:string})=>Boolean(VIDEO_EXT[String(file.type??"").split(";")[0]])||(!file.type&&/\.(mp4|mov|webm)$/i.test(file.name??""))||String(file.type).startsWith("video/");
export async function uploadEvidence(org:string,job:string,kind:"photo"|"signature"|"label"|"payment",blob:Blob){
 const video=kind==="photo"&&Boolean(VIDEO_EXT[blob.type]);
 if(video){if(blob.size<=0||blob.size>EVIDENCE_VIDEO_MAX_BYTES)throw Error("Vídeo inválido ou maior que 50 MB.");}
 else if(blob.size<=0||blob.size>5*1024*1024||!["image/jpeg","image/png","image/webp"].includes(blob.type)||kind==="signature"&&blob.type!=="image/png")throw Error("Imagem inválida ou maior que 5 MB.");
 const {data,error}=await supabase.auth.getUser();if(error||!data.user)throw Error("Sessão indisponível.");
 const ext=video?VIDEO_EXT[blob.type]:blob.type==="image/jpeg"?"jpg":blob.type==="image/webp"?"webp":"png";
 // Vídeos usam o prefixo "photo-" (regras de banco existentes); o tipo é dado pela extensão.
 const path=[org,job,data.user.id,kind+"-"+crypto.randomUUID()+"."+ext].join("/");
 const uploaded=await supabase.storage.from(bucket).upload(path,blob,{contentType:blob.type,upsert:false,cacheControl:"60"});if(uploaded.error)throw uploaded.error;
}
/** Valida o vídeo do motorista (até 30 s e 50 MB) antes de registrar a chegada ou enviar. */
export async function prepareEvidenceVideo(file:File):Promise<Blob>{
 const ext=file.name.split(".").pop()?.toLowerCase()??"";
 const type=VIDEO_EXT[file.type.split(";")[0]]?file.type.split(";")[0]:ext==="mov"?"video/quicktime":ext==="webm"?"video/webm":ext==="mp4"?"video/mp4":"";
 if(!type)throw Error("Use vídeo MP4, MOV ou WebM.");
 if(file.size<=0||file.size>EVIDENCE_VIDEO_MAX_BYTES)throw Error("O vídeo deve ter até 50 MB.");
 await assertFileContentMatches(file.type?file:new File([file],file.name,{type}));
 const url=URL.createObjectURL(file);
 try{
  const duration=await new Promise<number>((resolve,reject)=>{
   const el=document.createElement("video");el.preload="metadata";
   el.onloadedmetadata=()=>resolve(el.duration);el.onerror=()=>reject(Error("Não foi possível ler o vídeo."));el.src=url;
  });
  if(Number.isFinite(duration)&&duration>EVIDENCE_VIDEO_MAX_SECONDS+0.5)throw Error("O vídeo deve ter no máximo "+EVIDENCE_VIDEO_MAX_SECONDS+" segundos.");
 }finally{URL.revokeObjectURL(url);}
 return prepareVideoForUpload(file.type===type?file:new File([file],file.name,{type,lastModified:file.lastModified}));
}
export async function prepareEvidencePhoto(file:File):Promise<Blob>{
 if(!file.type.startsWith("image/")||file.size>25*1024*1024)throw Error("Selecione uma imagem de até 25 MB.");
 await assertFileContentMatches(file);
 const image=await createImageBitmap(file);
 try{
  const scale=Math.min(1,1800/Math.max(image.width,image.height));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Imagem indisponível.");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/jpeg",0.88));if(!blob)throw Error("Não foi possível preparar a foto.");return blob;
 }finally{image.close();}
}
// The person confirms the text before drawing. This is a captured acknowledgement, not identity verification or ICP-Brasil.
export async function prepareSignature(dataUrl:string,signer:string,statement:string):Promise<Blob>{
 const signature=await createImageBitmap(await (await fetch(dataUrl)).blob());
 try{
 const canvas=document.createElement("canvas");canvas.width=1200;canvas.height=560;const ctx=canvas.getContext("2d");if(!ctx)throw Error("Assinatura indisponível.");
 ctx.fillStyle="#fff";ctx.fillRect(0,0,1200,560);ctx.fillStyle="#111827";ctx.font="bold 34px sans-serif";ctx.fillText("Confirmação logística",40,60);ctx.font="26px sans-serif";
 ctx.fillText(statement,40,108,1120);ctx.fillText("Nome informado: "+signer,40,155,1120);
 const scale=Math.min(1120/signature.width,300/signature.height);ctx.drawImage(signature,40,205,signature.width*scale,signature.height*scale);
 const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));if(!blob)throw Error("Não foi possível preparar a assinatura.");return blob;
 }finally{signature.close();}
}

export async function evidenceUrls(paths:string[]):Promise<Record<string,string>>{
 if(!paths.length)return {};
 const {data,error}=await supabase.storage.from(bucket).createSignedUrls(paths,300);if(error)throw error;
 return Object.fromEntries((data??[]).filter(row=>row.path&&row.signedUrl&&!row.error).map(row=>[row.path!,row.signedUrl!]));
}
