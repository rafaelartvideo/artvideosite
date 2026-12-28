import type { ReactNode } from "react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";

export type UniSuggestion={label:string;text:string;send:boolean};
/** Tela inicial: mascote, saudação com a empresa ativa e apenas o que o usuário pode pedir. */
export function UniEmptyState({mascot,title,subtitle,suggestions,disabled,onPick,children}:{mascot:ReactNode;title:string;subtitle:string;suggestions:UniSuggestion[];disabled:boolean;onPick:(suggestion:UniSuggestion)=>void;children?:ReactNode}){
 return <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center gap-3 px-4 py-4 text-center">
  {mascot}
  <div className="space-y-1">
   <h2 className="text-xl font-bold text-foreground">{title}</h2>
   <p className="text-sm text-muted-foreground">{subtitle} Como posso ajudar?</p>
  </div>
  {!!suggestions.length&&<ul className="grid w-full gap-2 sm:grid-cols-2">{suggestions.map(suggestion=><li key={suggestion.label}>
   <AdminButton variant="secondary" size="sm" className="h-full w-full !justify-start !whitespace-normal !py-2 text-left" disabled={disabled} onClick={()=>onPick(suggestion)}>{suggestion.label}</AdminButton>
  </li>)}</ul>}
  {children}
 </div>;
}
