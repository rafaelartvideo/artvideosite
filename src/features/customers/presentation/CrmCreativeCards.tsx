import {useEffect,useRef,useState} from "react";
import {FileText,Image,Film,Eye} from "lucide-react";
import {supabase} from "@/lib/supabase";
export const CREATIVE_BUCKET="crm-campaign-creatives";
export type CreativeAsset={id:string;title:string;description:string;storage_path:string;mime_type:string;byte_size:number;archived:boolean;updated_at:string;thumbnailUrl?:string;linked?:boolean};
export const creativeSize=(n:number)=>n<1048576?(n/1024).toFixed(0)+" KB":(n/1048576).toFixed(1)+" MB";
export const creativeType=(mime:string)=>mime.startsWith("image/")?"Imagem":mime.startsWith("video/")?"Vídeo":"PDF";
// One private signed URL request per loaded page, no public bucket or periodic refresh.
export async function withCreativeThumbnails<T extends CreativeAsset>(assets:T[]):Promise<T[]>{
 const paths=assets.filter(a=>a.mime_type.startsWith("image/")||a.mime_type.startsWith("video/")).map(a=>a.storage_path);
 if(!paths.length)return assets;
 try{const {data,error}=await supabase.storage.from(CREATIVE_BUCKET).createSignedUrls(paths,900);if(error)return assets;const urls=new Map((data||[]).filter(x=>x.signedUrl).map(x=>[x.path,x.signedUrl]));return assets.map(a=>({...a,thumbnailUrl:urls.get(a.storage_path)}));}catch{return assets;}
}
export function CreativeThumbnail({asset,onOpen}:{asset:CreativeAsset;onOpen:()=>void}){
 const root=useRef<HTMLButtonElement>(null);const [visible,setVisible]=useState(false);const [failed,setFailed]=useState(false);
 useEffect(()=>{setFailed(false);},[asset.thumbnailUrl]);
 useEffect(()=>{const node=root.current;if(!node)return;if(typeof IntersectionObserver==="undefined"){setVisible(true);return;}const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:"120px"});observer.observe(node);return()=>observer.disconnect();},[]);
 const image=asset.mime_type.startsWith("image/"),video=asset.mime_type.startsWith("video/");const Icon=image?Image:video?Film:FileText;
 return <button ref={root} type="button" onClick={onOpen} aria-label={"Visualizar "+asset.title} className="group relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-muted/40">
 {visible&&asset.thumbnailUrl&&!failed?(image?<img src={asset.thumbnailUrl} alt={asset.title} loading="lazy" decoding="async" onError={()=>setFailed(true)} className="h-full w-full object-contain"/>:video?<video src={asset.thumbnailUrl+"#t=0.1"} preload="metadata" muted playsInline onError={()=>setFailed(true)} className="pointer-events-none h-full w-full object-contain"/>:<Icon size={34} className="text-muted-foreground"/>):<Icon size={34} className="text-muted-foreground"/>}
 <span className="absolute bottom-2 left-2 rounded bg-black/65 px-2 py-1 text-[10px] font-semibold text-white">{creativeType(asset.mime_type)}</span><span className="absolute right-2 top-2 rounded-md bg-black/60 p-1.5 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"><Eye size={15}/></span></button>;
}
