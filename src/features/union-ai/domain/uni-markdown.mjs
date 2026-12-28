// Markdown mínimo e seguro para as respostas: devolve uma árvore de dados, nunca HTML.
const INLINE=/(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\s][^*\n]*\*|\[[^\]\n]+\]\([^)\s]+\))/g;
export function parseInline(text){
 const parts=[];
 for(const piece of String(text??"").split(INLINE)){
  if(!piece)continue;
  const link=piece.match(/^\[([^\]\n]+)\]\(([^)\s]+)\)$/);
  if(link)parts.push(/^https:\/\//i.test(link[2])?{type:"link",text:link[1],url:link[2]}:{type:"text",text:link[1]});
  else if(piece.length>4&&piece.startsWith("**")&&piece.endsWith("**"))parts.push({type:"bold",text:piece.slice(2,-2)});
  else if(piece.length>2&&piece.startsWith("`")&&piece.endsWith("`"))parts.push({type:"code",text:piece.slice(1,-1)});
  else if(piece.length>2&&piece.startsWith("*")&&piece.endsWith("*")&&!piece.startsWith("**"))parts.push({type:"italic",text:piece.slice(1,-1)});
  else parts.push({type:"text",text:piece});
 }
 return parts;
}
const cells=line=>line.trim().replace(/^\||\|$/g,"").split("|").map(cell=>parseInline(cell.trim()));
const isRow=line=>/^\s*\|.*\|\s*$/.test(line??"");
const isDivider=line=>isRow(line)&&/^[\s|:-]+$/.test(line)&&line.includes("-");
export function parseMarkdown(source){
 const blocks=[],lines=String(source??"").replace(/\r/g,"").split("\n");
 let paragraph=[];
 const flush=()=>{if(paragraph.length){blocks.push({type:"paragraph",inline:parseInline(paragraph.join("\n"))});paragraph=[];}};
 for(let i=0;i<lines.length;i++){
  const line=lines[i];
  if(line.startsWith("```")){
   flush();const code=[];
   for(i++;i<lines.length&&!lines[i].startsWith("```");i++)code.push(lines[i]);
   blocks.push({type:"codeblock",text:code.join("\n")});continue;
  }
  if(isRow(line)&&isDivider(lines[i+1])){
   flush();const rows=[];
   for(i+=2;i<lines.length&&isRow(lines[i]);i++)rows.push(cells(lines[i]));
   i--;blocks.push({type:"table",head:cells(line),rows});continue;
  }
  const heading=line.match(/^#{1,6}\s+(.+)$/),bullet=line.match(/^\s*[-*•]\s+(.+)$/),numbered=line.match(/^\s*(\d{1,3})[.)]\s+(.+)$/);
  if(heading){flush();blocks.push({type:"heading",inline:parseInline(heading[1])});}
  else if(bullet||numbered){
   flush();
   const type=bullet?"list":"ordered",last=blocks[blocks.length-1];
   const item=parseInline(bullet?bullet[1]:numbered[2]);
   if(last?.type===type)last.items.push(item);else blocks.push(bullet?{type,items:[item]}:{type,start:Number(numbered[1]),items:[item]});
  }else if(!line.trim())flush();
  else paragraph.push(line);
 }
 flush();
 return blocks;
}
/** Texto corrido para leitura em voz alta: sem marcações, endereços ou blocos de código. */
export function speechText(source){
 return String(source??"").replace(/```[\s\S]*?```/g," ").replace(/^\s*\|[\s|:-]+\|\s*$/gm,"").replace(/\|/g,", ").replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").replace(/https?:\/\/\S+/g," ")
  .replace(/^\s*#{1,6}\s+/gm,"").replace(/^\s*[-*•]\s+/gm,"").replace(/[*`_>]/g,"").replace(/\n{2,}/g,". ").replace(/\s+/g," ").replace(/\.\s*\./g,".").trim();
}
