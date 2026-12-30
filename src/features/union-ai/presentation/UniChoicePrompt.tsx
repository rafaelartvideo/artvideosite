import { useState } from "react";
import { Search } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { filterOptions } from "../domain/uni-chat-view.mjs";

export type UniPrompt={field:string;title:string;type:"options"|"date";options:{value:string;label:string}[];draft:Record<string,unknown>};
export type UniChoice={field:string;value:string;label:string};
const SEARCH_FROM=9;

/** Respostas prontas do servidor. Escolher é opcional: responder por texto ou voz continua valendo. */
export function UniChoicePrompt({prompt,disabled,onChoose}:{prompt:UniPrompt;disabled:boolean;onChoose:(prompt:UniPrompt,choice:UniChoice)=>void}){
 const [query,setQuery]=useState(""),[date,setDate]=useState("");
 const options=filterOptions(prompt.options,query) as UniPrompt["options"];
 const field="rounded-md border border-border bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";
 return <fieldset className="mt-3 space-y-2 rounded-lg border border-border p-3" disabled={disabled}>
  <legend className="px-1 text-xs font-semibold">{prompt.title}</legend>
  {prompt.type==="date"?<form className="flex flex-wrap items-center gap-2" onSubmit={e=>{e.preventDefault();if(date)onChoose(prompt,{field:prompt.field,value:date,label:date.split("-").reverse().join("/")});}}>
   <input type="date" aria-label={prompt.title} value={date} onChange={e=>setDate(e.target.value)} className={field}/>
   <AdminButton size="sm" type="submit" disabled={disabled||!date}>Usar esta data</AdminButton>
  </form>:<>
   {prompt.options.length>=SEARCH_FROM&&<div className="relative max-w-xs">
    <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground"/>
    <input type="search" aria-label="Filtrar opções" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Filtrar opções" className={`${field} w-full pl-7`}/>
   </div>}
   <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
    {options.map(option=><AdminButton key={option.value} size="sm" variant="secondary" className="max-w-full !whitespace-normal text-left" disabled={disabled} onClick={()=>onChoose(prompt,{field:prompt.field,value:option.value,label:option.label})}>{option.label}</AdminButton>)}
    {!options.length&&<p className="text-xs text-muted-foreground">Nenhuma opção com esse nome.</p>}
   </div>
  </>}
 </fieldset>;
}
