import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Download, ExternalLink, FileText, LoaderCircle, PanelTop, Play, Video, Save, RotateCcw, RotateCw, Scan, X, ZoomIn, ZoomOut } from "lucide-react";
import { createPortal } from "react-dom";
import { PdfInlineViewer } from "@/shared/ui/admin/PdfInlineViewer";
import { useDetachedMediaWindow } from "./useDetachedMediaWindow";
import { rotatePhotoFile } from "@/shared/application/upload-file-optimizer";
import { downloadMediaWebp } from "../application/download-media-webp";
import { mediaViewerFitScale, mediaViewerPanBounds, normalizeMediaRotation } from "../domain/media-viewer-rotation";

type WhatsAppMediaViewerProps = {
  url:string;
  pdfSource?:Blob|string;
  downloadUrl?:string|null;
  type:string;
  name:string;
  onClose:()=>void;
  placement?:"drawer"|"viewport";
  initialRotation?: number;
  onSaveRotation?: (degrees:number)=>Promise<void>;
  navigation?: ReactNode;
  imageDownloads?: ReactNode;
  attribution?: { name: string; createdAt?: string | null };
  /** Match the already-loaded thumbnail request; conversion can fetch on demand. */
  reuseImageCache?: boolean;
  onRefreshImage?: () => Promise<unknown>;
  onDocumentAction?:(action:"open"|"download",owner:Window)=>Promise<void>;
};

// A prévia é apenas uma capa visual: nenhum vídeo ou URL privada é
// solicitado antes do clique. Não simular um frame que o provedor não enviou.
export function WhatsAppVideoPreview({name="Vídeo",busy=false,available=true,onOpen}:{
  name?:string;busy?:boolean;available?:boolean;onOpen:()=>void;
}){
  return <button type="button" disabled={busy||!available} onClick={onOpen}
    aria-label={available?"Reproduzir vídeo: "+name:"Vídeo indisponível"} aria-busy={busy}
    className="group relative flex aspect-video w-[220px] max-w-full items-center justify-center overflow-hidden rounded-md bg-slate-900 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default sm:w-[260px]">
    <Video size={70} strokeWidth={1} aria-hidden="true" className="absolute text-white/10"/>
    <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-black/60 ring-1 ring-white/25 transition-colors group-hover:bg-black/80">
      {busy?<LoaderCircle size={23} className="animate-spin"/>:<Play size={22} fill="currentColor" className="ml-0.5"/>}
    </span>
    <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/75 to-transparent px-2 pb-2 pt-5 text-left text-xs font-medium">
      {busy?"Carregando vídeo…":available?name:"Vídeo indisponível"}
    </span>
  </button>;
}

type Point = {x:number;y:number};
const MIN_ZOOM=1;
const MAX_ZOOM=5;
const clampZoom=(value:number)=>Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,value));

// A mesma visualização para imagens da conversa e arquivos do perfil do contato.
// Tocar na imagem nunca abre outra guia: zoom, movimento e abertura do arquivo são ações separadas.
export function UnionWhatsAppMediaViewer({
  url,downloadUrl,type,name,onClose,placement="viewport",onDocumentAction,pdfSource,initialRotation=0,onSaveRotation,navigation,imageDownloads,attribution,reuseImageCache=false,onRefreshImage,
}:WhatsAppMediaViewerProps){
  const isImage=type==="image"||type==="sticker";
  const isPhoto=type==="image";
  const isVideo=type==="video";
  // Todo PDF abre no leitor integrado (PdfInlineViewer), igual às imagens: nunca em outra guia.
  const effectivePdfSource=pdfSource??(type==="file"&&/\.pdf(?:[?#]|$)/i.test(name)?url:undefined);
  const [videoError,setVideoError]=useState(false);
  const videoRef=useRef<HTMLVideoElement|null>(null);
  const {detached,detach,reintegrate,error:windowError}=useDetachedMediaWindow(name);
  const [downloadBusy,setDownloadBusy]=useState(false);
  const [downloadError,setDownloadError]=useState("");
  const [corsFailedUrl,setCorsFailedUrl]=useState<string|null>(null);
  const [imageAttempt,setImageAttempt]=useState(0);
  const [imageResult,setImageResult]=useState<{key:string;status:"loaded"|"failed"}|null>(null);
  const imageRefreshGate=useRef(false);
  const autoRefreshUsed=useRef(false);
  const useImageCors=isPhoto&&!reuseImageCache&&corsFailedUrl!==url;
  const imageAttemptKey=JSON.stringify([url,useImageCors,imageAttempt]);
  const imageStatus=imageResult?.key===imageAttemptKey?imageResult.status:"loading";
  const retryImage=async()=>{
    if(imageRefreshGate.current)return;
    imageRefreshGate.current=true;
    setImageResult(null);
    try{await onRefreshImage?.();}catch{/* show retry state if the refreshed image still fails */}
    finally{imageRefreshGate.current=false;setImageAttempt(value=>value+1);}
  };
  const handleImageError=()=>{
    if(useImageCors){setCorsFailedUrl(url);return;}
    if(onRefreshImage&&!autoRefreshUsed.current){autoRefreshUsed.current=true;void retryImage();return;}
    setImageResult({key:imageAttemptKey,status:"failed"});
  };
  const downloadGate=useRef(false);
  const [zoom,setZoom]=useState(1);
  const [rotation,setRotation]=useState(normalizeMediaRotation(initialRotation));
  const [savingRotation,setSavingRotation]=useState(false);
  const saveGate=useRef(false);
  const [fitScale,setFitScale]=useState(1);
  const [pan,setPan]=useState<Point>({x:0,y:0});
  const zoomRef=useRef(1);
  const rotationRef=useRef(normalizeMediaRotation(initialRotation));
  const fitScaleRef=useRef(1);
  const viewportRef=useRef<HTMLDivElement|null>(null);
  const imageRef=useRef<HTMLImageElement|null>(null);
  const pointersRef=useRef(new Map<number,Point>());
  const dragRef=useRef<{pointerId:number;start:Point;pan:Point}|null>(null);
  const pinchRef=useRef<{distance:number;zoom:number}|null>(null);

  const clampPan=(x:number,y:number,level:number):Point=>{
    const viewport=viewportRef.current;
    const image=imageRef.current;
    if(!viewport||!image)return {x:0,y:0};
    const {maxX,maxY}=mediaViewerPanBounds({
      imageWidth:image.offsetWidth,imageHeight:image.offsetHeight,
      viewportWidth:viewport.clientWidth,viewportHeight:viewport.clientHeight,
      zoom:level,rotation:rotationRef.current,fitScale:fitScaleRef.current,
    });
    return {x:Math.max(-maxX,Math.min(maxX,x)),y:Math.max(-maxY,Math.min(maxY,y))};
  };
  const changeZoom=(value:number)=>{
    const next=clampZoom(value);
    zoomRef.current=next;
    setZoom(next);
    setPan(current=>clampPan(current.x,current.y,next));
  };
  const resetZoom=()=>{
    zoomRef.current=1;
    setZoom(1);
    setPan({x:0,y:0});
    pointersRef.current.clear();
    dragRef.current=null;
    pinchRef.current=null;
  };
  const rotateImage=(delta:-90|90)=>{
    if(saveGate.current)return;
    const next=normalizeMediaRotation(rotationRef.current+delta);
    rotationRef.current=next;
    setRotation(next);
    // Após girar, centraliza sem perder o nível de zoom escolhido.
    setPan({x:0,y:0});
    pointersRef.current.clear();
    dragRef.current=null;
    pinchRef.current=null;
  };
  const pointerDistance=()=>{
    const [a,b]=Array.from(pointersRef.current.values());
    return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0;
  };

  useEffect(()=>{
    const onEscape=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){event.preventDefault();event.stopPropagation();onClose();}
    };
    const ownerDocument=detached?.host.ownerDocument||viewportRef.current?.ownerDocument||document;
    ownerDocument.addEventListener("keydown",onEscape,true);
    return()=>ownerDocument.removeEventListener("keydown",onEscape,true);
  },[onClose,detached]);
  useEffect(()=>{
    zoomRef.current=1;
    setZoom(1);
    rotationRef.current=normalizeMediaRotation(initialRotation);
    setRotation(rotationRef.current);
    fitScaleRef.current=1;
    setFitScale(1);
    setPan({x:0,y:0});
    pointersRef.current.clear();
    dragRef.current=null;
    pinchRef.current=null;
  },[url,type,initialRotation]);
  useEffect(()=>{
    if(!isVideo)return;
    setVideoError(false);
    const video=videoRef.current;
    return()=>{
      if(video){
        video.pause();
        // StrictMode may rerun effects on the still-mounted player.
        // Release the source only when the old element actually leaves the DOM.
        queueMicrotask(()=>{
          if(!video.isConnected){video.removeAttribute("src");video.load();}
        });
      }
    };
  },[isVideo,url,detached]);
  useLayoutEffect(()=>{
    if(!isImage)return;
    const viewport=viewportRef.current;
    const image=imageRef.current;
    if(!viewport||!image)return;
    const syncDimensions=()=>{
      const fit=mediaViewerFitScale(
        image.offsetWidth,image.offsetHeight,
        viewport.clientWidth,viewport.clientHeight,rotationRef.current,
      );
      fitScaleRef.current=fit;
      setFitScale(current=>current===fit?current:fit);
      setPan(current=>{
        const next=clampPan(current.x,current.y,zoomRef.current);
        return next.x===current.x&&next.y===current.y?current:next;
      });
    };
    syncDimensions();
    // A imagem e o modal podem mudar de tamanho após carregar ou redimensionar.
    const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(syncDimensions):null;
    observer?.observe(viewport);
    observer?.observe(image);
    const ownerWindow=viewport.ownerDocument.defaultView||window;
    ownerWindow.addEventListener("resize",syncDimensions);
    return()=>{
      observer?.disconnect();
      ownerWindow.removeEventListener("resize",syncDimensions);
    };
  },[isImage,url,rotation,detached,imageAttemptKey]);
  useEffect(()=>{
    if(!isImage)return;
    const viewport=viewportRef.current;
    if(!viewport)return;
    const onWheel=(event:WheelEvent)=>{
      if(!event.deltaY)return;
      event.preventDefault();
      event.stopPropagation();
      changeZoom(zoomRef.current*(event.deltaY<0?1.2:1/1.2));
    };
    // Non-passive para o scroll ampliar a imagem sem rolar a tela que está atrás.
    viewport.addEventListener("wheel",onWheel,{passive:false});
    return()=>viewport.removeEventListener("wheel",onWheel);
  },[isImage,detached]);

  const onPointerDown=(event:React.PointerEvent<HTMLImageElement>)=>{
    if(event.pointerType==="mouse"&&event.button!==0)return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pointersRef.current.size===2){
      dragRef.current=null;
      pinchRef.current={distance:pointerDistance(),zoom:zoomRef.current};
    }else if(zoomRef.current>1){
      dragRef.current={
        pointerId:event.pointerId,
        start:{x:event.clientX,y:event.clientY},
        pan,
      };
    }
  };
  const onPointerMove=(event:React.PointerEvent<HTMLImageElement>)=>{
    if(!pointersRef.current.has(event.pointerId))return;
    pointersRef.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pointersRef.current.size===2&&pinchRef.current){
      const nextDistance=pointerDistance();
      if(pinchRef.current.distance>0){
        changeZoom(pinchRef.current.zoom*nextDistance/pinchRef.current.distance);
      }
      return;
    }
    const drag=dragRef.current;
    if(drag?.pointerId===event.pointerId&&zoomRef.current>1){
      setPan(clampPan(
        drag.pan.x+event.clientX-drag.start.x,
        drag.pan.y+event.clientY-drag.start.y,
        zoomRef.current,
      ));
    }
  };
  const onPointerEnd=(event:React.PointerEvent<HTMLImageElement>)=>{
    pointersRef.current.delete(event.pointerId);
    if(dragRef.current?.pointerId===event.pointerId)dragRef.current=null;
    if(pointersRef.current.size<2)pinchRef.current=null;
    if(event.type!=="lostpointercapture"&&event.currentTarget.hasPointerCapture(event.pointerId)){
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const downloadPhoto=async()=>{
    if(downloadGate.current||imageStatus!=="loaded")return;
    downloadGate.current=true;
    setDownloadBusy(true);
    setDownloadError("");
    try{
      const doc=detached?.host.ownerDocument||viewportRef.current?.ownerDocument||document;
      if(initialRotation){
        const response=await fetch(url,{credentials:"omit"});
        if(!response.ok)throw Error("Imagem indisponível.");
        const blob=await response.blob();
        const corrected=await rotatePhotoFile(new File([blob],name,{type:blob.type}),initialRotation);
        const correctedUrl=URL.createObjectURL(corrected);
        try{await downloadMediaWebp(null,correctedUrl,name,doc);}finally{URL.revokeObjectURL(correctedUrl);}
      }else await downloadMediaWebp(imageRef.current,url,name,doc);
    }catch{
      setDownloadError("Não foi possível baixar a imagem em WebP. Reabra a foto e tente novamente.");
    }finally{
      downloadGate.current=false;
      setDownloadBusy(false);
    }
  };
  const documentAction=async(action:"open"|"download",owner:Window)=>{
    if(!onDocumentAction||downloadGate.current)return;
    downloadGate.current=true;setDownloadBusy(true);setDownloadError("");
    try{await onDocumentAction(action,owner);}catch(error){setDownloadError(error instanceof Error?error.message:"Arquivo indisponível.");}
    finally{downloadGate.current=false;setDownloadBusy(false);}
  };
  const saveRotation=async()=>{
    if(!onSaveRotation||saveGate.current||rotation===normalizeMediaRotation(initialRotation))return;
    saveGate.current=true;setSavingRotation(true);setDownloadError("");
    try{await onSaveRotation(rotation);}
    catch{setDownloadError("Não foi possível salvar a rotação. Tente novamente.");}
    finally{saveGate.current=false;setSavingRotation(false);}
  };
  const canSaveRotation=Boolean(isPhoto&&onSaveRotation);
  const rotationDirty=isPhoto&&onSaveRotation&&rotation!==normalizeMediaRotation(initialRotation);
  const viewer=<div data-crm-media-overlay="true" data-crm-media-placement={detached?"detached":placement} role="dialog" aria-modal={!detached} aria-label="Visualizar arquivo"
    onClick={event=>{event.stopPropagation();if(!detached&&event.target===event.currentTarget)onClose();}}
    className={`${detached?"relative h-dvh w-full bg-background":placement==="drawer"?"pointer-events-auto absolute inset-0 z-50 bg-black/55":"fixed inset-0 z-[200] bg-black/55"} pointer-events-auto flex flex-col items-center gap-3 p-4`}>

    <button type="button" onClick={onClose} aria-label="Fechar visualização"
      className="absolute right-4 top-4 z-10 rounded-full bg-black/65 p-2 text-white hover:bg-black/80">
      <X size={23}/>
    </button>
    <div ref={viewportRef} data-wheel-zoom={isImage ? true : undefined} className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden"
      onClick={event=>{if(!detached&&event.target===event.currentTarget)onClose();}}
      aria-label={isImage?"Visualização da imagem — use a roda do mouse, dois dedos ou os botões para ampliar":undefined}>
      {isImage
        ?<div className="relative flex h-full min-h-0 w-full items-center justify-center" onClick={event=>{if(!detached&&event.target===event.currentTarget)onClose();}}>
          <img key={imageAttemptKey} ref={imageRef} crossOrigin={useImageCors?"anonymous":undefined} src={url} alt={name} draggable={false}
          onLoad={()=>setImageResult({key:imageAttemptKey,status:"loaded"})}
          onError={handleImageError}
          onDragStart={event=>event.preventDefault()}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onLostPointerCapture={onPointerEnd}
          onDoubleClick={()=>zoom>1?resetZoom():changeZoom(2)}
          style={{transform:"translate3d("+pan.x+"px,"+pan.y+"px,0) rotate("+rotation+"deg) scale("+(zoom*fitScale)+")",
            touchAction:"none",cursor:zoom>1?"grab":"zoom-in"}}
          className={`max-h-full max-w-full select-none object-contain ${imageStatus==="loaded"?"":"invisible"}`}/>
          {imageStatus==="loading"&&<div role="status" aria-label="Carregando imagem" className="pointer-events-none absolute inset-0 flex items-center justify-center"><LoaderCircle size={28} className="animate-spin text-white"/></div>}
          {imageStatus==="failed"&&<div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center text-sm text-white"><span>Não foi possível carregar a imagem.</span><button type="button" onClick={()=>void retryImage()} className="rounded-md bg-card px-3 py-2 font-semibold text-card-foreground">Tentar novamente</button></div>}
          </div>
        :type==="video"
          ?<div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-3"
            onClick={event=>{if(!detached&&event.target===event.currentTarget)onClose();}}>
            {/* O player já nasce expandido; os metadados só são solicitados após abrir a capa. */}
            <div className="flex h-full max-h-[76dvh] min-h-0 w-full max-w-[1000px] items-center justify-center overflow-hidden rounded-lg bg-black shadow-xl">
              <video key={url} ref={videoRef} controls playsInline preload="metadata" autoPlay={false} src={url}
                aria-label={name} onError={()=>setVideoError(true)}
                className="block h-full min-h-0 w-full object-contain"/>
            </div>
            {videoError&&<p role="alert" className="shrink-0 rounded-md bg-black/75 px-3 py-2 text-center text-sm text-white">Não foi possível reproduzir este vídeo. Feche e abra novamente ou baixe o arquivo.</p>}
          </div>
          :type==="audio"
            ?<audio controls src={url} className="w-full max-w-sm"/>
            :effectivePdfSource
              ?<div className="h-full min-h-0 w-full max-w-[1000px] overflow-hidden rounded-lg bg-card shadow-xl"><PdfInlineViewer source={effectivePdfSource} title={name} className="h-full"/></div>
              :<FileText size={54} className="text-white"/>}
    </div>
    {isImage&&<div className="@container w-full shrink-0">
      {/* Reserva o espaço do botão mesmo quando oculto. O centro da barra não depende da rotação. */}
      <div className={canSaveRotation?"grid w-full grid-cols-[auto_auto] items-center justify-center gap-2 @min-[520px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]":"flex justify-center"}>
      <div role="group" aria-label="Controles da imagem"
        className={`flex shrink-0 items-center gap-1 rounded-lg bg-black/65 p-1 text-white ${canSaveRotation?"@min-[520px]:col-start-2":""}`}>
      <button type="button" onClick={()=>changeZoom(zoomRef.current/1.25)} disabled={zoom<=MIN_ZOOM}
        aria-label="Reduzir zoom" title="Reduzir zoom"
        className="rounded-md p-2 hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-35">
        <ZoomOut size={17}/>
      </button>
      <span className="min-w-12 text-center text-xs font-semibold tabular-nums">{Math.round(zoom*100)}%</span>
      <button type="button" onClick={()=>changeZoom(zoomRef.current*1.25)} disabled={zoom>=MAX_ZOOM}
        aria-label="Ampliar zoom" title="Ampliar zoom"
        className="rounded-md p-2 hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-35">
        <ZoomIn size={17}/>
      </button>
      <button type="button" onClick={resetZoom} disabled={zoom===MIN_ZOOM}
        aria-label="Restaurar zoom" title="Restaurar zoom"
        className="rounded-md border-l border-white/20 p-2 hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-35">
        <Scan size={16}/>
      </button>
      <button type="button" onClick={()=>rotateImage(-90)}
        aria-label="Girar imagem 90 graus à esquerda" title="Girar 90° à esquerda"
        className="rounded-md border-l border-white/20 p-2 hover:bg-white/15">
        <RotateCcw size={17}/>
      </button>
      <button type="button" onClick={()=>rotateImage(90)}
        aria-label="Girar imagem 90 graus à direita" title="Girar 90° à direita"
        className="rounded-md p-2 hover:bg-white/15">
        <RotateCw size={17}/>
      </button>
      </div>
      {canSaveRotation&&<div data-media-rotation-save-slot="true" className="flex shrink-0 justify-start @min-[520px]:col-start-3">
        <button type="button" disabled={!rotationDirty||savingRotation} onClick={()=>void saveRotation()} aria-label="Salvar rotação" title="Salvar rotação"
          className={`inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-md bg-primary text-xs font-semibold text-primary-foreground shadow-sm disabled:opacity-60 @min-[400px]:w-[120px] ${rotationDirty||savingRotation?"":"invisible"}`}>
          {savingRotation?<LoaderCircle size={15} className="animate-spin"/>:<Save size={15}/>}
          <span className="hidden @min-[400px]:inline">{savingRotation?"Salvando...":"Salvar rotação"}</span>
        </button>
      </div>}
      </div>
    </div>}
    <div className="flex max-w-full shrink-0 flex-wrap items-center justify-center gap-3 rounded-lg bg-black/65 px-3 py-2">
      <div className="min-w-0 max-w-full text-white">
        <span className="block max-w-[60vw] truncate text-sm font-semibold">{name}</span>
        {attribution && <div className="break-words text-xs text-white/90" aria-live="polite">
          <span>Anexado por: <strong>{attribution.name}</strong></span>
          {attribution.createdAt && <span className="block text-white/75">{new Date(attribution.createdAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</span>}
        </div>}
      </div>
      {isPhoto ? <>
        {navigation}
        <button type="button" onClick={detached?reintegrate:detach} title={detached?"Reintegrar ao CRM":"Abrir arquivo em janela destacada"}
          className={`${detached?"inline-flex":"admin-desktop-window-control hidden md:inline-flex"} shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-bold text-card-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground`}>
          {detached?<PanelTop size={14}/>:<ExternalLink size={14}/>}
          {detached?"Reintegrar ao CRM":"Destacar janela"}
        </button>
        {imageDownloads||<button type="button" onClick={()=>void downloadPhoto()} disabled={downloadBusy||imageStatus!=="loaded"}
          aria-label="Baixar imagem em WebP" title="Baixar imagem em WebP"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-bold text-card-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50">
          {downloadBusy?<LoaderCircle size={14} className="animate-spin"/>:<Download size={14}/>}
          {downloadBusy?"Baixando...":"Baixar"}
        </button>}
      </> : isVideo ? null : onDocumentAction&&type==="file"?<button type="button" disabled={downloadBusy} onClick={event=>void documentAction("open",event.currentTarget.ownerDocument.defaultView||window)} className="shrink-0 rounded-md border border-border bg-card px-3 py-2 text-xs font-bold text-card-foreground">Abrir arquivo</button> : <a href={url} target="_blank" rel="noopener noreferrer"
        className="shrink-0 rounded-md border border-border bg-card px-3 py-2 text-xs font-bold text-card-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground">
        Abrir arquivo
      </a>}
      {(type==="file"||isVideo) && (onDocumentAction?<button type="button" disabled={downloadBusy} onClick={event=>void documentAction("download",event.currentTarget.ownerDocument.defaultView||window)} className="shrink-0 rounded-md border border-border bg-card px-3 py-2 text-xs font-bold text-card-foreground">Baixar</button>:<a href={downloadUrl||url} target="_blank" rel="noopener noreferrer"
        download={name} className="shrink-0 rounded-md border border-border bg-card px-3 py-2 text-xs font-bold text-card-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground">
        Baixar
      </a>)}
    </div>
    {(windowError||downloadError)&&<p role="alert" className="max-w-full rounded-md bg-black/80 px-3 py-2 text-xs text-white">{windowError||downloadError}</p>}
  </div>;
  return detached?createPortal(viewer,detached.host):viewer;
}
