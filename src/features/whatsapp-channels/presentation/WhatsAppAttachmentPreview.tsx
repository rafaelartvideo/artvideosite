import { useEffect, useRef, useState } from "react";
import { FileText, LoaderCircle, Play, X } from "lucide-react";
import { createPortal } from "react-dom";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { UnionWhatsAppMediaViewer } from "./UnionWhatsAppMediaViewer";

function PdfThumbnail({file}:{file:File}){
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
  useEffect(()=>{
    let cancelled=false;
    let loadingTask:any;
    let renderTask:any;
    setStatus("loading");
    void (async()=>{
      try{
        const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
        const data=new Uint8Array(await file.arrayBuffer());
        if(cancelled)return;
        pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
        loadingTask=pdfjs.getDocument({data,useSystemFonts:true,isEvalSupported:false});
        const doc=await loadingTask.promise;
        if(cancelled)return;
        const page=await doc.getPage(1);
        if(cancelled)return;
        const canvas=canvasRef.current;
        if(!canvas)return;
        const base=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(120/base.width,144/base.height)});
        canvas.width=Math.max(1,Math.ceil(viewport.width));
        canvas.height=Math.max(1,Math.ceil(viewport.height));
        const canvasContext=canvas.getContext("2d",{alpha:false});
        if(!canvasContext)throw Error("Canvas unavailable");
        renderTask=page.render({canvas,canvasContext,viewport});
        await renderTask.promise;
        if(!cancelled)setStatus("ready");
      }catch{if(!cancelled)setStatus("error");}
    })();
    return()=>{
      cancelled=true;
      try{renderTask?.cancel();}catch{}
      if(loadingTask)void loadingTask.destroy().catch(()=>{});
    };
  },[file]);
  return <span className="relative flex h-full w-full items-center justify-center overflow-hidden bg-muted">
    <canvas ref={canvasRef} className={status==="ready"?"h-full w-full object-contain bg-white":"hidden"} aria-hidden="true"/>
    {status==="loading"?<LoaderCircle size={15} className="animate-spin text-primary"/>:status==="error"?<FileText size={22}/>:null}
  </span>;
}

/** Shared local attachment preview: no upload or protocol is created to preview. */
export function WhatsAppAttachmentPreview({file,url,onRemove,disabled=false}:{
  file:File;url:string|null;onRemove:()=>void;disabled?:boolean;
}){
  const [open,setOpen]=useState(false);
  const pdf=file.type==="application/pdf";
  const image=file.type.startsWith("image/");
  const video=file.type.startsWith("video/");
  const audio=file.type.startsWith("audio/");
  const type=image?"image":video?"video":audio?"audio":"file";
  useEffect(()=>setOpen(false),[file,url]);
  return <div className="mb-2 flex min-w-0 items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
    <button type="button" disabled={!url} onClick={()=>setOpen(true)} aria-label={"Visualizar anexo: "+file.name}
      className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-card text-muted-foreground hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60">
      {image&&url?<img src={url} alt="" className="h-full w-full object-cover"/>:
        pdf?<PdfThumbnail file={file}/>:video&&url?<span className="relative h-full w-full"><video src={url} muted playsInline preload="metadata" className="h-full w-full object-cover"/><Play size={16} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/60 text-white"/></span>:audio?<Play size={20}/>:<FileText size={22}/>}
    </button>
    <button type="button" disabled={!url} onClick={()=>setOpen(true)} className="min-w-0 flex-1 text-left hover:text-primary">
      <span className="block truncate font-semibold" title={file.name}>{file.name}</span>
      <span className="block text-muted-foreground">{(file.size/1048576).toFixed(2)} MB</span>
    </button>
    <button type="button" disabled={disabled} onClick={onRemove} aria-label="Remover anexo" className="shrink-0 rounded p-1 hover:bg-muted disabled:opacity-50"><X size={17}/></button>
    {open&&url&&createPortal(<UnionWhatsAppMediaViewer url={url} type={type} name={file.name} pdfSource={pdf?file:undefined} onClose={()=>setOpen(false)}/>,document.body)}
  </div>;
}
