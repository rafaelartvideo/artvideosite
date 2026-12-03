import { SaxesParser } from "npm:saxes@6.0.0";
import { classifyDocument } from "./document-party.mjs";
export function capturedMetadata(xml:string,model:string,cnpj:string,key:string){
  const empty={issuer_name:null as string|null,document_number:null as string|null,document_total:null as string|null,recipient_name:null as string|null,fiscal_direction:classifyDocument({model,company:cnpj,key})};
  if(!["nfe","nfce","cte","nfse"].includes(model)||/<!DOCTYPE|<!ENTITY/i.test(xml))return empty;
  const values=new Map<string,string>(),stack:{name:string;text:string}[]=[];
  const parser=new SaxesParser({xmlns:true});
  let invalid=false;
  parser.on("error",()=>{invalid=true;});
  parser.on("opentag",tag=>{if(stack.length>=80)throw Error("XML_DEPTH");stack.push({name:tag.local,text:""});});
  const append=(value:string)=>{if(stack.length){const node=stack[stack.length-1];if(node.text.length<512)node.text=(node.text+value).slice(0,512);}};
  parser.on("text",append);parser.on("cdata",append);
  parser.on("closetag",()=>{const path=stack.map(n=>n.name).join("/"),node=stack.pop();if(node&&node.text.trim()&&values.size<12000&&!values.has(path))values.set(path,node.text.trim());});
  try{parser.write(xml).close();}catch{return empty;}
  if(invalid)return empty;
  const pick=(...paths:string[])=>{for(const suffix of paths){const matches=[...values].filter(([p])=>p===suffix||p.endsWith("/"+suffix));if(matches.length===1)return matches[0][1];}return null;};
  const name=model==="nfe"||model==="nfce"?pick("NFe/infNFe/emit/xNome"):model==="cte"?pick("CTe/infCte/emit/xNome"):pick("NFSe/infNFSe/emit/xNome","Nfse/InfNfse/PrestadorServico/RazaoSocial","InfNfse/PrestadorServico/RazaoSocial");
  const number=model==="nfe"||model==="nfce"?pick("NFe/infNFe/ide/nNF"):model==="cte"?pick("CTe/infCte/ide/nCT"):pick("NFSe/infNFSe/nNFSe","Nfse/InfNfse/Numero","InfNfse/Numero");
  const amount=model==="nfe"||model==="nfce"?pick("NFe/infNFe/total/ICMSTot/vNF"):model==="cte"?pick("CTe/infCte/vPrest/vTPrest"):pick("NFSe/infNFSe/valores/vLiq","InfNfse/ValoresNfse/ValorLiquidoNfse","InfNfse/Servico/Valores/ValorServicos");
  const issuer=model==="nfe"||model==="nfce"?pick("NFe/infNFe/emit/CNPJ"):model==="nfse"?pick("NFSe/infNFSe/emit/CNPJ","InfNfse/PrestadorServico/IdentificacaoPrestador/Cnpj","InfNfse/DeclaracaoPrestacaoServico/InfDeclaracaoPrestacaoServico/Prestador/CpfCnpj/Cnpj"):null;
  const recipient=model==="nfe"||model==="nfce"?pick("NFe/infNFe/dest/CNPJ"):model==="nfse"?pick("DPS/infDPS/toma/CNPJ","InfNfse/TomadorServico/IdentificacaoTomador/CpfCnpj/Cnpj","InfNfse/DeclaracaoPrestacaoServico/InfDeclaracaoPrestacaoServico/TomadorServico/IdentificacaoTomador/CpfCnpj/Cnpj"):null;
  const recipientName=model==="nfe"||model==="nfce"?pick("NFe/infNFe/dest/xNome"):model==="nfse"?pick("DPS/infDPS/toma/xNome","InfNfse/TomadorServico/RazaoSocial","InfNfse/DeclaracaoPrestacaoServico/InfDeclaracaoPrestacaoServico/TomadorServico/RazaoSocial"):null;
  return {fiscal_direction:classifyDocument({model,company:cnpj,issuer,recipient,key}),recipient_name:recipientName?.slice(0,240)||null,issuer_name:name?.slice(0,240)||null,document_number:number?.slice(0,50)||null,document_total:amount&&/^\d{1,15}(?:\.\d{1,2})?$/.test(amount)?amount:null};
}

export async function refreshCapturedMetadata(admin:any,row:any,cnpj:string){
 const original=await admin.storage.from("fiscal-originals").download(row.storage_key);
 if(original.error||!original.data||original.data.size>10*1024*1024)return false;
 const xml=await original.data.text();
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(xml))),b=>b.toString(16).padStart(2,"0")).join("");
 if(hash!==row.sha256)return false;
 const metadata=capturedMetadata(xml,row.document_type,cnpj,row.fiscal_key);
 const checked=new Date().toISOString();
 const saved=await admin.from("fiscal_captured_documents").update({...metadata,metadata_checked_at:checked,direction_checked_at:checked})
 .eq("id",row.id).eq("organization_id",row.organization_id).eq("binding_id",row.binding_id).eq("account_id",row.account_id).eq("cnpj",cnpj).eq("sha256",row.sha256).is("direction_checked_at",null);
 if(saved.error)return false;
 Object.assign(row,metadata,{metadata_checked_at:checked,direction_checked_at:checked});return true;
}
