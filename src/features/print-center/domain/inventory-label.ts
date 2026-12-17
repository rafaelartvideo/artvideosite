import {barcode39,createElement, type LabelDesign, type LabelPaper, type LabelElement} from "./label-design";
import {safePrintDesign} from "./adaptive-label";

export type InventoryLabelSeed={name:string;values:Record<string,string>};
type ProductLabelRecord={name?:string|null;sku?:string|null;manufacturer_code?:string|null;barcode?:string|null;brands?:{name?:string|null}|null;inventory?:{sku?:string|null}|null};
export function inventoryLabelSeed(product:ProductLabelRecord,variation=""):InventoryLabelSeed{
 const sku=String(product.sku||product.inventory?.sku||"").trim();
 const name=String(product.name||"Produto").trim();
 return {name:("Etiqueta · "+name).slice(0,100),values:{produto:name,sku,codigo_produto:String(product.manufacturer_code||"").trim(),gtin:String(product.barcode||"").trim(),marca:String(product.brands?.name||"").trim(),variante:variation.trim()}};
}
export function inventoryLabelDesign(paper:LabelPaper,values:Record<string,string>):LabelDesign{
 const scaleX=paper.width/32,scaleY=paper.height/23;
 const elements:LabelElement[]=[];
 const add=(kind:LabelElement["kind"],value:string,x:number,y:number,w:number,h:number,font=6,bold=false,align:LabelElement["align"]="center")=>elements.push({...createElement(kind,paper),value,x:x*scaleX,y:y*scaleY,w:w*scaleX,h:h*scaleY,font:Math.max(4,Math.min(72,font*Math.min(scaleX,scaleY))),bold,align});
 add("text","{{produto}}",1,0.7,30,5.4,7,true);
 if(values.variante)add("text","{{variante}}",1,6.1,30,4.1,5.5);
 else if(values.marca)add("text","{{marca}}",1,6.1,30,4.1,5.5);
 const reference=values.codigo_produto?"{{codigo_produto}}":values.gtin?"GTIN: {{gtin}}":"";
 if(reference)add("text",reference,1,10.2,30,3,5.5,true);
 const code=barcode39(values.sku||"");
 // Code 39 uppercases input. Preserve the exact SKU via QR when case or physical module width would be unsafe.
 let useBarcode=!!code&&code.text===values.sku&&(29.5*scaleX)/code.width>=.25;
 if(useBarcode&&code){
  add("barcode","{{sku}}",1.25,13,29.5,7.75);
  const fitted=safePrintDesign({paper,elements},values).elements.find(e=>e.kind==="barcode");
  if(!fitted||fitted.w/code.width<.25){elements.pop();useBarcode=false;}
 }
 if(!useBarcode){
  const qrSize=Math.min(paper.width*.45,paper.height*.45,Math.max(8,10*Math.min(scaleX,scaleY)));
  const qx=paper.width*.035,qy=paper.height-qrSize-Math.min(1.3,paper.height*.06);
  elements.push({...createElement("qr",paper),value:"{{sku}}",x:qx,y:qy,w:qrSize,h:qrSize});
  const x=qx+qrSize+Math.min(1,paper.width*.035);
  elements.push({...createElement("text",paper),value:"SKU: {{sku}}",x,y:qy,w:paper.width-x-Math.min(1,paper.width*.035),h:qrSize,font:Math.max(4,Math.min(72,6*Math.min(scaleX,scaleY))),bold:true,align:"left"});
 }
 return {paper:{...paper},elements};
}
