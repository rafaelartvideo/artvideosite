import { supabase } from "@/lib/supabase";
export async function invokeUni(body:Record<string,unknown>):Promise<any>{
 const {data,error}=await supabase.functions.invoke("union-ai-text",{body});
 if(error){let message="Não foi possível consultar o Uni.";try{message=(await (error as any).context?.json())?.error||message;}catch{/* no response */}throw Error(message);}
 if(!data?.success)throw Error(data?.error||"Resposta do Uni indisponível.");
 return data;
}
// Resize, strip EXIF and limit transfer. Do not retain the original file.
export async function prepareUniImage(file:File):Promise<string>{
 if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>10_000_000)throw Error("Selecione JPG, PNG ou WEBP de até 10 MB.");
 const bitmap=await createImageBitmap(file);
 try{
  const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Não foi possível preparar a imagem.");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  for(const quality of [.90,.78,.65]){const image=canvas.toDataURL("image/jpeg",quality);if(image.length<1_950_000)return image;}
  throw Error("Imagem muito grande. Recorte a região que deseja analisar.");
 }finally{bitmap.close();}
}
