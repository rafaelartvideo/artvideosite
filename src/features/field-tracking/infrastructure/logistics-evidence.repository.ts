import {supabase} from "@/lib/supabase";
const bucket="logistics-evidence";
export type Evidence={path:string;created_at:string;actor_id:string;kind:"photo"|"signature"|"label"};
export async function listEvidence(org:string,job:string):Promise<Evidence[]>{
 const {data,error}=await supabase.rpc("list_logistics_evidence",{p_org:org,p_job:job});if(error)throw error;return (data??[]) as Evidence[];
}
export async function evidenceUrl(path:string){
 const {data,error}=await supabase.storage.from(bucket).createSignedUrl(path,300);if(error||!data?.signedUrl)throw error??Error("Evidência indisponível.");return data.signedUrl;
}
export async function uploadEvidence(org:string,job:string,kind:"photo"|"signature"|"label",blob:Blob){
 if(blob.size<=0||blob.size>5*1024*1024||!["image/jpeg","image/png","image/webp"].includes(blob.type)||kind==="signature"&&blob.type!=="image/png")throw Error("Imagem inválida ou maior que 5 MB.");
 const {data,error}=await supabase.auth.getUser();if(error||!data.user)throw Error("Sessão indisponível.");
 const ext=blob.type==="image/jpeg"?"jpg":blob.type==="image/webp"?"webp":"png";
 const path=[org,job,data.user.id,kind+"-"+crypto.randomUUID()+"."+ext].join("/");
 const uploaded=await supabase.storage.from(bucket).upload(path,blob,{contentType:blob.type,upsert:false,cacheControl:"60"});if(uploaded.error)throw uploaded.error;
}
export async function prepareEvidencePhoto(file:File):Promise<Blob>{
 if(!file.type.startsWith("image/")||file.size>25*1024*1024)throw Error("Selecione uma imagem de até 25 MB.");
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
