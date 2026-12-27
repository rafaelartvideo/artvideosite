import { useEffect, useState } from "react";
import { AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { listUniOrderPhotos, type UniOrderPhoto } from "../infrastructure/uni-order-media.repository";

export function UniPhotoPicker({organizationId,orderId,onClose,onPick}:{organizationId:string;orderId:string;onClose:()=>void;onPick:(photo:UniOrderPhoto)=>void}){
 const [photos,setPhotos]=useState<UniOrderPhoto[]|null>(null),[error,setError]=useState("");
 useEffect(()=>{
  let active=true;
  listUniOrderPhotos(organizationId,orderId).then(list=>{if(active)setPhotos(list);}).catch(e=>{if(active)setError(e.message);});
  return ()=>{active=false;};
 },[organizationId,orderId]);
 return <AdminDialog open onClose={onClose} title="Fotos da OS" className="max-w-2xl">
  {error?<p role="alert" className="text-sm text-destructive">{error}</p>:!photos?<p className="text-sm text-muted-foreground">Carregando fotos…</p>:!photos.length?<p className="text-sm text-muted-foreground">Esta OS não tem fotos disponíveis para o seu perfil.</p>:
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{photos.map(photo=><button key={photo.id} type="button" onClick={()=>onPick(photo)} title={photo.name} className="motion-interactive overflow-hidden rounded-lg border border-border hover:border-primary">
    <img src={photo.url} alt={photo.name} loading="lazy" className="aspect-square w-full object-cover"/>
   </button>)}</div>}
 </AdminDialog>;
}
