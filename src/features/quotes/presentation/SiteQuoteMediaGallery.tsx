import { useEffect, useState } from "react";
import { Camera, Maximize2 } from "lucide-react";
import { OrderImageLightbox } from "@/features/orders/presentation/OrderImages";
import { useCrmStorageRotations,rotatedThumbnailStyle } from "@/shared/application/useCrmImageRotation";
import { supabase } from "@/lib/supabase";
import { AdminSectionEmpty, Section } from "@/shared/ui/admin/AdminLayout";

type Photo={id:string;name:string;kind:string;url:string;path:string};
const labels:Record<string,string>={
  equipment:"Registros do sintoma",label:"Etiqueta",site:"Local do serviço",
};

/** Reutilizado na solicitação do site e na OS convertida. Nunca usa URL pública. */
export function SiteQuoteMediaGallery({quoteId,organizationId}:{
  quoteId:string;organizationId:string;
}){
  const [items,setItems]=useState<Photo[]>([]);
  const [viewing,setViewing]=useState<Photo|null>(null);
  const rotations=useCrmStorageRotations("quote-images",items.map(item=>item.path));
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    setLoading(true);setError("");setItems([]);setViewing(null);
    void (async()=>{
      try{
        const result=await supabase.from("quote_media")
          .select("id,storage_path,file_name,kind")
          .eq("organization_id",organizationId).eq("quote_request_id",quoteId)
          .order("created_at",{ascending:true}).limit(12);
        if(result.error)throw result.error;
        const rows=result.data||[];
        const photos=await Promise.all(rows.map(async item=>{
          const signed=await supabase.storage.from("quote-images")
            .createSignedUrl(item.storage_path,60*15);
          if(signed.error||!signed.data?.signedUrl)throw signed.error||new Error("Foto indisponível.");
          return {id:item.id,name:item.file_name,kind:item.kind,path:item.storage_path,url:signed.data.signedUrl};
        }));
        if(active)setItems(photos);
      }catch{
        if(active)setError("Não foi possível carregar os anexos.");
      }finally{if(active)setLoading(false);}
    })();
    return()=>{active=false;};
  },[quoteId,organizationId]);
  return <Section title="Fotos da solicitação">
    {loading?<p className="text-xs text-muted-foreground">Carregando fotos...</p>:
      error?<p role="alert" className="text-xs text-destructive">{error}</p>:
      !items.length?<AdminSectionEmpty>Nenhuma foto anexada.</AdminSectionEmpty>:
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {items.map(photo=><button type="button" key={photo.id} onClick={()=>setViewing(photo)} aria-label={"Abrir foto: "+(labels[photo.kind]||photo.name)}
          className="group overflow-hidden rounded-lg border border-border bg-muted/20 transition-colors hover:border-primary/50">
          <div className="relative aspect-[4/3] overflow-hidden bg-muted/30" style={{containerType:"size"}}>
            <img src={photo.url} alt={labels[photo.kind]||photo.name}
              loading="lazy" style={rotatedThumbnailStyle(rotations.degrees[photo.path]||0)} className="object-cover"/>
          </div>
          <div className="flex items-center justify-between gap-1 px-3 py-2 text-xs">
            <span className="min-w-0 truncate font-semibold">{labels[photo.kind]||photo.name}</span>
            <Maximize2 size={13} className="shrink-0 text-muted-foreground"/>
          </div>
        </button>)}
      </div>}
    {viewing&&<OrderImageLightbox image={{key:viewing.id,url:viewing.url,name:viewing.name,storageImage:{bucket:"quote-images",path:viewing.path}}} description="Foto da solicitação" onClose={()=>setViewing(null)}/>}
  </Section>;
}
