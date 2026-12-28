import { supabase } from "@/lib/supabase";
import { createEventParser } from "../domain/uni-stream.mjs";

async function errorMessage(error:any){
 if(error?.name==="FunctionsFetchError")return "Sem conexão com o Uni. Confira a internet e tente novamente.";
 try{return (await error.context?.json())?.error||"Não foi possível consultar o Uni.";}
 catch{return "Não foi possível consultar o Uni.";}
}
export async function invokeUni(body:Record<string,unknown>,signal?:AbortSignal):Promise<any>{
 const {data,error}=await supabase.functions.invoke("union-ai-text",{body,...(signal?{signal}:{})});
 if(error)throw Error(await errorMessage(error));
 if(!data?.success)throw Error(data?.error||"Resposta do Uni indisponível.");
 return data;
}
export async function streamUni(body:Record<string,unknown>,{signal,onDelta,onStatus}:{signal:AbortSignal;onDelta:(text:string)=>void;onStatus:(status:string)=>void}):Promise<any>{
 const {data,error}=await supabase.functions.invoke("union-ai-text",{body:{...body,stream:true},signal});
 if(error)throw Error(await errorMessage(error));
 // Sem streaming no servidor, a resposta chega inteira em JSON.
 if(!(data instanceof Response)){
  if(!data?.success)throw Error(data?.error||"Resposta do Uni indisponível.");
  return data;
 }
 let result:any=null,failure="";
 const parse=createEventParser((event:string,value:any)=>{
  if(event==="delta")onDelta(String(value.text??""));
  else if(event==="status")onStatus(String(value.status??""));
  else if(event==="done")result=value;
  else if(event==="error")failure=value.error||"Falha na consulta.";
 });
 const reader=data.body!.getReader(),decoder=new TextDecoder();
 for(;;){
  const {done,value}=await reader.read();
  if(done)break;
  parse(decoder.decode(value,{stream:true}));
 }
 if(failure)throw Error(failure);
 if(!result?.success)throw Error("A resposta foi interrompida antes de terminar.");
 return result;
}
export async function blobToBase64(blob:Blob):Promise<string>{
 const bytes=new Uint8Array(await blob.arrayBuffer());
 let binary="";
 for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
 return btoa(binary);
}
// Redimensiona, remove EXIF e limita o envio. O arquivo original não é retido.
export async function prepareUniImage(file:Blob):Promise<string>{
 if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>10_000_000)throw Error("Selecione JPG, PNG ou WEBP de até 10 MB.");
 const bitmap=await createImageBitmap(file);
 try{
  const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Não foi possível preparar a imagem.");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  for(const quality of [.90,.78,.65]){const image=canvas.toDataURL("image/jpeg",quality);if(image.length<1_450_000)return image;}
  throw Error("Imagem muito grande. Recorte a região que deseja analisar.");
 }finally{bitmap.close();}
}
