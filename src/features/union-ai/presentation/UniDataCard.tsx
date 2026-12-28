import { ExternalLink } from "lucide-react";
import { Link } from "react-router";
import { AdminButton } from "@/shared/ui/admin/AdminFormControls";
export type UniCard={title:string;subtitle?:string;stats?:{label:string;value:string;tone?:"danger"}[];columns:string[];rows:{cells:string[];href?:string;pick?:string}[];link?:{label:string;href:string};note?:string};

/** Tabela de dados consultados no CRM: os valores vêm prontos do servidor. */
export function UniDataCard({card,onPick,onNavigate,busy}:{card:UniCard;onPick?:(message:string)=>void;onNavigate?:()=>void;busy?:boolean}){
 const pickable=Boolean(onPick)&&card.rows.some(row=>row.pick);
 return <section aria-label={card.title} className="overflow-hidden rounded-xl border border-border bg-card">
  <header className="border-b border-border px-3 py-2"><h3 className="text-sm font-semibold text-foreground">{card.title}</h3>{card.subtitle&&<p className="text-xs text-muted-foreground">{card.subtitle}</p>}</header>
  {card.stats?.length?<dl className="flex flex-wrap gap-x-6 gap-y-2 border-b border-border px-3 py-2">{card.stats.map(stat=><div key={stat.label}><dt className="text-[11px] text-muted-foreground">{stat.label}</dt>
   <dd className={`text-base font-bold tabular-nums ${stat.tone==="danger"?"text-destructive":"text-foreground"}`}>{stat.value}</dd></div>)}</dl>:null}
  {card.rows.length?<div className="overflow-x-auto"><table className="w-full text-left text-xs">
   <thead className="bg-muted/60 text-muted-foreground"><tr>{card.columns.map(column=><th key={column} scope="col" className="whitespace-nowrap px-3 py-1.5 font-medium">{column}</th>)}{pickable&&<th scope="col"><span className="sr-only">Escolher</span></th>}</tr></thead>
   <tbody>{card.rows.map((row,index)=><tr key={index} className="border-t border-border">
    {row.cells.map((cell,column)=><td key={column} className="px-3 py-1.5 align-top tabular-nums">{column===0&&row.href?<Link to={row.href} onClick={onNavigate} className="font-medium text-primary underline underline-offset-2">{cell}</Link>:cell}</td>)}
    {pickable&&<td className="px-2 py-1 text-right">{row.pick&&<AdminButton variant="ghost" size="sm" disabled={busy} onClick={()=>onPick?.(row.pick!)}>Selecionar</AdminButton>}</td>}
   </tr>)}</tbody></table></div>:<p className="px-3 py-3 text-xs text-muted-foreground">Nenhum registro neste filtro.</p>}
  {(card.link||card.note)&&<footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground"><span>{card.note}</span>
   {card.link&&<Link to={card.link.href} onClick={onNavigate} className="inline-flex items-center gap-1 font-medium text-primary">{card.link.label}<ExternalLink size={12} aria-hidden="true"/></Link>}</footer>}
 </section>;
}
