import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMediaUrl } from "@/shared/application/useMediaUrl";
import { OrderImageLightbox } from "@/features/orders/presentation/OrderImages";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";

export type InventoryProductPhoto = {
  mediaId?: string | null;
  src?: string | null;
  name: string;
};

type Props = InventoryProductPhoto & {
  photos?: InventoryProductPhoto[];
  startIndex?: number;
  onClose: () => void;
};

export function InventoryProductImageLightbox({ mediaId, src, name, photos, startIndex = 0, onClose }: Props) {
  const [index, setIndex] = useState(startIndex);
  const hasMultiple = Boolean(photos && photos.length > 1);
  const active = photos?.[index] || { mediaId, src, name };
  const { url } = useMediaUrl(active.mediaId || null);
  const imageUrl = active.src || url;

  useEffect(() => {
    if (!hasMultiple || !photos) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      setIndex(current => (current + (event.key === "ArrowRight" ? 1 : photos.length - 1)) % photos.length);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasMultiple, photos]);

  return <OrderImageLightbox key={active.mediaId || imageUrl || active.name}
    image={{key:active.mediaId||imageUrl||active.name,mediaId:active.mediaId||undefined,url:imageUrl||undefined,name:active.name}}
    onClose={onClose} description={hasMultiple ? String(index+1)+" de "+photos!.length+" fotos" : "Imagem do produto"}
    navigation={hasMultiple&&photos?<div className="flex items-center gap-1">
      <AdminButton variant="secondary" size="sm" ariaLabel="Foto anterior" title="Foto anterior" onClick={()=>setIndex(current=>(current-1+photos.length)%photos.length)}><ChevronLeft size={16}/></AdminButton>
      <AdminButton variant="secondary" size="sm" ariaLabel="Próxima foto" title="Próxima foto" onClick={()=>setIndex(current=>(current+1)%photos.length)}><ChevronRight size={16}/></AdminButton>
    </div>:undefined}/>;
}
