import { useEffect,useRef,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera,ImagePlus,UserRound,X } from "lucide-react";
import { AdminButton,Section } from "@/shared/ui/admin/AdminLayout";
import { readRegistrationPhoto } from "../infrastructure/registration-photo.repository";
import { OrderImageLightbox } from "@/features/orders/presentation/OrderImages";
import { DeviceCaptureBridge } from "@/features/orders/presentation/DeviceCaptureBridge";

export function RegistrationPhotoField({org,entityId,file,onChange,disabled}:{org:string|null;entityId?:string|null;file:File|null;onChange:(file:File|null)=>void;disabled:boolean}){
 const gallery=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null);
 const [preview,setPreview]=useState("");
 const [error,setError]=useState("");
 const [viewing,setViewing]=useState(false);
 const existing=useQuery({queryKey:["registration-photo",org,entityId],enabled:!!org&&!!entityId,queryFn:()=>readRegistrationPhoto(org!,entityId!),staleTime:10*60_000,retry:false});
 useEffect(()=>{if(!file){setPreview("");return;}const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url);},[file]);
 const select=(next?:File)=>{if(!next)return;if(!next.type.startsWith("image/")||next.size>20*1024*1024){setError("Selecione uma imagem de até 20 MB.");return;}setError("");onChange(next);};
 const url=file?preview:existing.data;
 return <Section title="Foto do cadastro">
  <div className="flex flex-wrap items-center gap-4">
   <button type="button" disabled={!url} aria-label="Visualizar foto do cadastro" onClick={()=>setViewing(true)} className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-muted text-muted-foreground">{url?<img src={url} alt="Foto do cadastro" className="size-full object-cover"/>:<UserRound size={36}/>}</button>
   <div className="min-w-0 flex-1 space-y-2">
    <input ref={gallery} type="file" accept="image/*" className="hidden" onChange={e=>{select(e.target.files?.[0]);e.target.value="";}}/>
    <input ref={camera} type="file" accept="image/*" capture="user" className="hidden" onChange={e=>{select(e.target.files?.[0]);e.target.value="";}}/>
    <div className="flex flex-wrap items-center gap-2">
     <AdminButton type="button" variant="secondary" disabled={disabled} onClick={()=>gallery.current?.click()}><ImagePlus size={16}/> {url?"Trocar":"Selecionar"}</AdminButton>
     <AdminButton type="button" variant="secondary" className="admin-local-camera-action" disabled={disabled} onClick={()=>camera.current?.click()}><Camera size={16}/> Câmera</AdminButton>
     <DeviceCaptureBridge context="registration" standalonePhotos disabled={disabled} onSerial={()=>undefined} onPhoto={photo=>{if(disabled||!photo.type.startsWith("image/")||photo.size>20*1024*1024)throw Error("Não foi possível receber esta foto.");select(photo);}} onRemoveCapturedPhoto={photo=>{if(disabled)throw Error("Cadastro ocupado.");if(file===photo)onChange(null);}} isCapturedPhotoPresent={photo=>file===photo}/>
     {file&&<AdminButton type="button" variant="ghost" disabled={disabled} onClick={()=>onChange(null)}><X size={16}/> Descartar alteração</AdminButton>}
    </div>
    <p className="text-xs text-muted-foreground">Foto opcional, vinculada ao cadastro desta empresa.</p>
    {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
    {existing.isError&&!file&&<p role="alert" className="text-xs text-muted-foreground">Não foi possível consultar a foto atual.</p>}
   </div>
  </div>
  {viewing&&url&&<OrderImageLightbox image={{key:url,url,name:"Foto do cadastro",file:file||undefined}} description="Foto do cadastro." onClose={()=>setViewing(false)}/>}
 </Section>;
}
