import { useEffect, useState } from "react";

// Files stay only in this mobile page's memory, never transferred to another OS automatically.
export function MobilePendingFiles({files,onClear}:{files:File[];onClear:()=>void}) {
  const [links,setLinks]=useState<Array<{file:File;url:string}>>([]);
  useEffect(()=>{
    const next=files.map(file=>({file,url:URL.createObjectURL(file)}));
    setLinks(next);
    return ()=>next.forEach(link=>URL.revokeObjectURL(link.url));
  },[files]);
  if(!files.length)return null;
  return <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
    <p className="font-bold">Arquivos com envio não confirmado</p>
    <p className="text-xs">Salve os arquivos no celular e confira a OS antes de reenviar, para não duplicar evidências.</p>
    {links.map(({file,url},index)=><a key={index} href={url} download={file.name||"arquivo"} className="block truncate rounded-lg border border-amber-200 bg-white px-3 py-2 font-semibold">Salvar {file.name||"arquivo"}</a>)}
    <button type="button" onClick={onClear} className="rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs font-bold">Limpar arquivos pendentes</button>
  </section>;
}
