export type ElementKind = "text" | "qr" | "barcode" | "image" | "line" | "box";
export type LabelElement = { id:string; kind:ElementKind; value:string; x:number; y:number; w:number; h:number; font:number; bold:boolean; italic?:boolean; underline?:boolean; align:"left"|"center"|"right"; rotation:number };
export type LabelPaper = { width:number; height:number; columns:number; gap:number; margin:number; offset:number; maxWidth:number; horizontalOffset?:number; dpi?:203|300; rowGap?:number; feed?:LabelFeed };
/** "sensor": o driver para em cada intervalo (GAP/tarja); "continuous": o CRM informa o passo da fileira. */
export type LabelFeed="sensor"|"continuous";
export const MAX_ROW_GAP=20;
export const MAX_PAGE_HEIGHT=297;
export const isA4Paper=(p:LabelPaper)=>p.maxWidth===210&&p.width===190&&p.height===277;
export type LabelDesign = { paper:LabelPaper; elements:LabelElement[] };
export const DEFAULT_PAPER:LabelPaper = {width:32,height:23,columns:3,gap:3,margin:1,offset:0,maxWidth:104};
export const PAPER_A4:LabelPaper = {width:190,height:277,columns:1,gap:0,margin:10,offset:0,maxWidth:210};
export const MAX_QUANTITY=500;
export const MAX_ELEMENTS=30;
export const paperWidth=(p:LabelPaper)=>p.columns*p.width+(p.columns-1)*p.gap+2*p.margin;
const finite=(n:unknown,min:number,max:number)=>typeof n==="number"&&Number.isFinite(n)&&n>=min&&n<=max;
export function validPaper(p:LabelPaper) {
 return !!p&&finite(p.width,10,200)&&finite(p.height,10,297)&&Number.isInteger(p.columns)&&finite(p.columns,1,6)&&finite(p.gap,0,15)&&finite(p.margin,0,20)&&finite(p.offset,-5,5)&&finite(p.maxWidth,20,210)&&paperWidth(p)<=p.maxWidth+0.0001&&(p.horizontalOffset===undefined||finite(p.horizontalOffset,-5,5))&&(p.dpi===undefined||p.dpi===203||p.dpi===300)&&(p.rowGap===undefined||finite(p.rowGap,0,MAX_ROW_GAP))&&(p.feed===undefined||p.feed==="sensor"||p.feed==="continuous");
}
/**
 * Geometria das páginas enviadas ao driver.
 * Com sensor, cada fileira é uma página com a altura da etiqueta e a impressora encontra o próximo intervalo.
 * Em avanço contínuo a página inclui o espaçamento; fileiras agrupadas evitam arredondar o passo a cada uma.
 * Todas as páginas têm a mesma altura, por isso o grupo precisa dividir o total de fileiras.
 */
export function planFeed(p:LabelPaper,rows:number){
 if(isA4Paper(p))return {rowsPerPage:1,pitch:MAX_PAGE_HEIGHT,pageHeight:MAX_PAGE_HEIGHT,top:(MAX_PAGE_HEIGHT-p.height)/2};
 if(p.feed!=="continuous")return {rowsPerPage:1,pitch:p.height,pageHeight:p.height,top:0};
 const pitch=p.height+(p.rowGap??0);
 let rowsPerPage=Math.max(1,Math.min(rows,Math.floor(MAX_PAGE_HEIGHT/pitch)));
 while(rowsPerPage>1&&rows%rowsPerPage)rowsPerPage--;
 return {rowsPerPage,pitch,pageHeight:Math.min(MAX_PAGE_HEIGHT,rowsPerPage*pitch),top:0};
}
export function imageSource(value:string){return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)&&value.length<=350000;}
const chars="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";
const enc=[0x034,0x121,0x061,0x160,0x031,0x130,0x070,0x025,0x124,0x064,0x109,0x049,0x148,0x019,0x118,0x058,0x00d,0x10c,0x04c,0x01c,0x103,0x043,0x142,0x013,0x112,0x052,0x007,0x106,0x046,0x016,0x181,0x0c1,0x1c0,0x091,0x190,0x0d0,0x085,0x184,0x0c4,0x0a8,0x0a2,0x08a,0x02a];
export function barcode39(value:string) {
 const text=value.toUpperCase();
 if(!text||text.length>40||[...text].some(c=>!chars.includes(c))) return null;
 let x=10;const bars:{x:number;width:number}[]=[];
 for(const c of "*"+text+"*"){
  const code=c==="*"?0x094:enc[chars.indexOf(c)];
  for(let i=0;i<9;i++){const width=(code&(1<<(8-i)))?3:1;if(i%2===0)bars.push({x,width});x+=width;}
  x+=1;
 }
 return {bars,width:x+10,text};
}
export function resolveVariables(value:string,values:Record<string,string>){return value.replace(/\{\{([\w.-]+)\}\}/g,(match,key)=>Object.prototype.hasOwnProperty.call(values,key)?values[key]:match);}
export function createElement(kind:ElementKind,paper:LabelPaper):LabelElement{
 const w=kind==="qr"?Math.min(15,paper.width-2):paper.width-2;
 return {id:crypto.randomUUID(),kind,value:kind==="text"?"Texto":kind==="qr"?"https://unionworld.com.br":kind==="barcode"?"123456":"",x:1,y:1,w,h:Math.min(kind==="qr"?w:kind==="line"?1:10,paper.height-2),font:10,bold:true,align:"center",rotation:0};
}
export function initialDesign(paper=DEFAULT_PAPER):LabelDesign{return {paper:{...paper},elements:[{...createElement("text",paper),y:1,h:paper.height-2,value:"IDENTIFICAÇÃO"}]};}
export function validDesign(d:LabelDesign,values:Record<string,string>={}):boolean{
 if(!d||!validPaper(d.paper)||!Array.isArray(d.elements)||!d.elements.length||d.elements.length>MAX_ELEMENTS)return false;
 const ids=new Set<string>();
 return d.elements.every(e=>{
  if(!e||typeof e.id!=="string"||ids.has(e.id)||!["text","qr","barcode","image","line","box"].includes(e.kind)||typeof e.value!=="string"||!finite(e.x,0,d.paper.width)||!finite(e.y,0,d.paper.height)||!finite(e.w,.5,d.paper.width)||!finite(e.h,.5,d.paper.height)||e.x+e.w>d.paper.width+.001||e.y+e.h>d.paper.height+.001||!finite(e.font,4,72)||!finite(e.rotation,-180,180)||typeof e.bold!=="boolean"||(e.italic!==undefined&&typeof e.italic!=="boolean")||(e.underline!==undefined&&typeof e.underline!=="boolean")||!["left","center","right"].includes(e.align))return false;
  ids.add(e.id);
  if(e.kind==="image")return imageSource(e.value);
  const v=resolveVariables(e.value,values);
  if(e.kind==="barcode")return !!barcode39(v);
  if(e.kind==="qr")return !!v&&v.length<=500;
  return v.length<=2000;
 });
}
/** A saved template may contain variables not supplied until print time. */
export function validTemplate(d:LabelDesign):boolean{
 if(!d||!Array.isArray(d.elements))return false;
 const values:Record<string,string>=Object.create(null);
 for(const e of d.elements){if(!e||typeof e.value!=="string")return false;for(const match of e.value.matchAll(/\{\{([\w.-]+)\}\}/g)) values[match[1]]="A1";}
 return validDesign(d,values);
}
export function fitElement(e:LabelElement,p:LabelPaper):LabelElement{
 const w=Math.max(.5,Math.min(e.w,p.width)),h=Math.max(.5,Math.min(e.h,p.height));
 return {...e,w,h,x:Math.max(0,Math.min(e.x,p.width-w)),y:Math.max(0,Math.min(e.y,p.height-h))};
}
export function planRows(quantity:number,columns:number,start:number){
 if(!Number.isInteger(quantity)||quantity<1||quantity>MAX_QUANTITY||!Number.isInteger(columns)||columns<1||columns>6||!Number.isInteger(start)||start<1||start>columns)throw Error("Confira a quantidade e a posição inicial.");
 return Array.from({length:Math.ceil((quantity+start-1)/columns)},(_,row)=>Array.from({length:columns},(_,col)=>{const i=row*columns+col-start+1;return i>=0&&i<quantity?i:null;}));
}
export function parseBatch(text:string):Record<string,string>[] {
 if(text.length>200000)throw Error("Arquivo de lote muito grande.");
 const delimiter=text.split(/\r?\n/,1)[0].includes(";")?";":",";
 const lines:string[][]=[];let line:string[]=[],field="",quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(c===delimiter&&!quoted){line.push(field);field="";}else if(c==="\n"&&!quoted){line.push(field.replace(/\r$/,""));lines.push(line);line=[];field="";}else field+=c;}
 if(quoted)throw Error("CSV com aspas não fechadas.");if(field||line.length){line.push(field.replace(/\r$/,""));lines.push(line);}
 const headers=(lines.shift()||[]).map(v=>v.trim().replace(/^\uFEFF/,""));
 if(!headers.length||headers.some(v=>!/^[\w.-]+$/.test(v))||new Set(headers).size!==headers.length)throw Error("Use cabeçalhos únicos, sem espaços (ex.: produto;preco).");
 const rows=lines.filter(row=>row.some(v=>v.trim())).map(row=>{if(row.length!==headers.length)throw Error("Todas as linhas devem ter o mesmo número de colunas.");return Object.fromEntries(headers.map((key,i)=>[key,row[i]]));});
 if(!rows.length||rows.length>MAX_QUANTITY)throw Error("Importe de 1 a 500 linhas.");
 return rows;
}
