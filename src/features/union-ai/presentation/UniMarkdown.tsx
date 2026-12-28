import { Fragment } from "react";
import { parseMarkdown } from "../domain/uni-markdown.mjs";

type Inline={type:string;text:string;url?:string};
const inline=(parts:Inline[])=>parts.map((part,i)=>part.type==="bold"?<strong key={i}>{part.text}</strong>
 :part.type==="italic"?<em key={i}>{part.text}</em>
 :part.type==="code"?<code key={i} className="rounded bg-muted px-1 font-mono text-[0.9em]">{part.text}</code>
 :part.type==="link"?<a key={i} href={part.url} target="_blank" rel="noopener noreferrer" className="underline">{part.text}</a>
 :<Fragment key={i}>{part.text}</Fragment>);
export function UniMarkdown({text}:{text:string}){
 return <div className="space-y-2 break-words">{(parseMarkdown(text) as any[]).map((block,i)=>{
  if(block.type==="heading")return <p key={i} className="font-semibold">{inline(block.inline)}</p>;
  if(block.type==="list")return <ul key={i} className="list-disc space-y-1 pl-5">{block.items.map((item:Inline[],j:number)=><li key={j}>{inline(item)}</li>)}</ul>;
  if(block.type==="ordered")return <ol key={i} start={block.start} className="list-decimal space-y-1 pl-5">{block.items.map((item:Inline[],j:number)=><li key={j}>{inline(item)}</li>)}</ol>;
  if(block.type==="table")return <div key={i} className="overflow-x-auto rounded-md border border-border"><table className="w-full text-left text-xs">
   <thead className="bg-muted/60"><tr>{block.head.map((cell:Inline[],j:number)=><th key={j} className="px-2 py-1.5 font-semibold">{inline(cell)}</th>)}</tr></thead>
   <tbody>{block.rows.map((row:Inline[][],j:number)=><tr key={j} className="border-t border-border">{row.map((cell,k)=><td key={k} className="px-2 py-1.5 align-top">{inline(cell)}</td>)}</tr>)}</tbody>
  </table></div>;
  if(block.type==="codeblock")return <pre key={i} className="overflow-x-auto rounded-md bg-muted p-2 font-mono text-xs">{block.text}</pre>;
  return <p key={i} className="whitespace-pre-wrap">{inline(block.inline)}</p>;
 })}</div>;
}
