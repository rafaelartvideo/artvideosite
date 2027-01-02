import { warrantyA4CanvasFit } from "../domain/warranty-a4-layout";
import { supabase } from "@/lib/supabase";
import { getCompanyPrintContext } from "@/features/settings/infrastructure/company-settings.repository";
import { loadWarrantyCertificateTemplate, loadWarrantyCertificateOrderItems, type CertificateOrderItem } from "./warranty-certificate-template";

import { warrantyFinancialRows, warrantyMoney } from "../domain/warranty-financial";

export type WarrantyOption = { id:string; organization_id:string; equipment_type_id:string; label:string; warranty_days:number; is_default:boolean; price:number|null; percentage?:number|null; sort_order:number };
export type WarrantyDraft = { label:string; warranty_days:number; is_default:boolean; price?:number|string|null; percentage?:number|string|null };
export type WarrantyCertificate = { id:string; organization_id:string; service_order_id:string; certificate_number:number; warranty_option_label:string; warranty_days:number; warranty_amount?:number; starts_at:string; expires_at:string; issued_at:string; snapshot:Record<string,string|null> };

export async function listWarrantyOptions(org:string):Promise<WarrantyOption[]> {
 const {data,error}=await supabase.from("equipment_warranty_options").select("*").eq("organization_id",org).order("sort_order");
 if(error)throw error;return data||[];
}
export async function saveWarrantyOptions(org:string,typeId:string,options:WarrantyDraft[]) {
 const {error}=await supabase.rpc("save_equipment_warranty_options_v1",{p_organization_id:org,p_equipment_type_id:typeId,p_options:options.map(option=>({...option,price:option.price==null?null:Number(option.price),percentage:option.percentage==null?null:Number(option.percentage)}))});if(error)throw error;
}
export async function loadWarrantyCertificate(org:string,orderId:string):Promise<WarrantyCertificate|null> {
 const {data,error}=await supabase.from("service_order_warranty_certificates").select("*").eq("organization_id",org).eq("service_order_id",orderId).maybeSingle();
 if(error)throw error;return data as WarrantyCertificate|null;
}
export type WarrantyStartSelection = { starts_on:string; locked:boolean; min_date:string; max_date:string };
export async function selectWarrantyStart(org:string,orderId:string,date?:string):Promise<WarrantyStartSelection> {
 const {data,error}=await (supabase as any).rpc("order_warranty_start_v1",{p_organization_id:org,p_service_order_id:orderId,p_starts_on:date||null});
 if(error)throw error;
 if(!data?.starts_on)throw new Error("Data da garantia não encontrada.");
 return data as WarrantyStartSelection;
}
export async function issueWarrantyCertificate(org:string,orderId:string,optionId:string|null) {
 const {data,error}=await supabase.rpc("issue_service_order_warranty_v1",{p_organization_id:org,p_service_order_id:orderId,p_warranty_option_id:optionId});
 if(error)throw error;return data as WarrantyCertificate;
}
const esc=(v:unknown)=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const br=(s:string|null|undefined)=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(s||"");return m?m[3]+"/"+m[2]+"/"+m[1]:"—";};
/** A formatação é aplicada apenas ao exibir: os dados salvos permanecem intactos. */
const documentMask=(input:unknown)=>{
  const raw=String(input??"").trim(), digits=raw.replace(/\D/g,"");
  if(digits.length===11) return digits.slice(0,3)+"."+digits.slice(3,6)+"."+digits.slice(6,9)+"-"+digits.slice(9);
  if(digits.length===14) return digits.slice(0,2)+"."+digits.slice(2,5)+"."+digits.slice(5,8)+"/"+digits.slice(8,12)+"-"+digits.slice(12);
  return raw||"—";
};
const phoneMask=(input:unknown)=>{
  const raw=String(input??"").trim();
  let digits=raw.replace(/\D/g,"");
  if(digits.startsWith("55")&&(digits.length===12||digits.length===13)) digits=digits.slice(2);
  if(digits.length===11) return "("+digits.slice(0,2)+") "+digits.slice(2,3)+" "+digits.slice(3,7)+"-"+digits.slice(7);
  if(digits.length===10) return "("+digits.slice(0,2)+") "+digits.slice(2,6)+"-"+digits.slice(6);
  return raw||"—";
};
const field=(key:string,value:unknown)=>'<div class="field"><span>'+esc(key)+'</span><b>'+esc(value||"—")+'</b></div>';

/** Modelo A4 HTML/CSS: impressão e Salvar em PDF pelo navegador; sem QR Code nem dependências externas. */
export async function buildWarrantyCertificateHtml(cert:WarrantyCertificate):Promise<string> {
  const [company,template,orderItems]=await Promise.all([getCompanyPrintContext(cert.organization_id),loadWarrantyCertificateTemplate(cert.organization_id),loadWarrantyCertificateOrderItems(cert.organization_id,cert.service_order_id)]);
  const d=cert.snapshot||{};
  const isCoveredReturn=d.covered_return===true && Boolean(d.original_os_number);
  const todayInBrazil=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const sealText=cert.expires_at<todayInBrazil?"PRAZO<br>ENCERRADO":"GARANTIA<br>ATIVA";
  const code="CG-"+cert.starts_at.slice(0,4)+"-"+String(cert.certificate_number).padStart(6,"0");
  const mark=(kind:string)=>{
    const paths:Record<string,string>={
      file:'<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
      clipboard:'<rect x="5" y="5" width="14" height="17" rx="2"/><path d="M9 5V3h6v2M8 11h8M8 15h8"/>',
      calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6M17 2v6M3 10h18M8 14h3M14 14h3"/>',
      user:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-3a8 8 0 0 1 16 0v3"/>',
      screen:'<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 22h8M12 18v4"/>',
      tool:'<path d="M14.7 6.3a1 1 0 0 0 1.1 1.1l3.2-3.2a6 6 0 0 1-7.8 7.8l-6.9 6.9a2.2 2.2 0 0 0 3.1 3.1l6.9-6.9a6 6 0 0 1 7.8-7.8z"/>',
      shield:'<path d="M12 2l9 4v6c0 6-4 9-9 11-5-2-9-5-9-11V6z"/><path d="M8 12l3 3 5-6"/>',
      check:'<path d="M5 12l4 4L19 6"/>',
      approved:'<path d="M4.5 12.5l4.8 4.8L20 6.5"/>',
      excluded:'<path d="M6 6l12 12M18 6L6 18"/>',
      warning:'<circle cx="12" cy="12" r="9"/><path d="M12 7v7M12 18h.01"/>',
      pen:'<path d="M4 20l4-.8L20 7l-3-3L5 16z"/>'
    };
    return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+(paths[kind]||paths.file)+'</svg>';
  };
  const brandCompany=String(company.name||d.organization_name||"Assistência técnica");
  const artvideoBrand=/artvideo/i.test(brandCompany);
  const logoCaption=artvideoBrand ? "Artvideo" : brandCompany;
  const logo=company.logoUrl
    ? '<div class="brand-lockup"><img class="brand-logo" src="'+esc(company.logoUrl)+'" alt="Logo '+esc(brandCompany)+'"><div class="brand-wordmark">'+(artvideoBrand?'<small>Eletrônica</small>':'')+'<strong>'+esc(logoCaption)+'</strong><span>'+esc(template.brand_subtitle)+'</span></div></div>'
    : '<div class="brand-fallback"><span><strong>'+esc(brandCompany)+'</strong></span></div>';
  const metric=(icon:string,label:string,value:string)=>'<div class="metric">'+mark(icon)+'<div><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div></div>';
  const line=(label:string,value:unknown,essential=true)=>{
    const missing=!String(value??"").trim() || /^[-–—]+$/.test(String(value).trim());
    if(missing&&!essential)return "";
    return '<div class="data-line"><span>'+esc(label)+'</span><b>'+esc(missing?"Não informado":value)+'</b></div>';
  };
  const section=(label:string,icon:string,inside:string)=>'<section class="block"><div class="ribbon"><span class="ribbon-icon">'+mark(icon)+'</span><strong>'+esc(label)+'</strong></div><div class="block-body">'+inside+'</div></section>';
  const displayItems=(items:CertificateOrderItem[],emptyText:string)=>items.length
    ? '<ul class="certificate-items">'+items.map(item=>
      '<li><strong>'+esc(item.name)+'</strong>'+(item.quantity!==1?'<span>Qtd. '+esc(item.quantity)+'</span>':'')+
      (item.amount!==null?'<b class="item-price">'+esc(warrantyMoney(item.amount))+'</b>':'')+
      (item.description?'<small>'+esc(item.description)+'</small>':'')+'</li>').join("")+'</ul>'
    : '<p class="empty-items">'+esc(emptyText)+'</p>';
  const services=displayItems(orderItems.services,"Nenhum serviço registrado na OS.");
  const products=displayItems(orderItems.products,"Nenhum produto registrado na OS.");
  const financial= '<div class="financial-summary">'+warrantyFinancialRows(orderItems.financial).filter(row=>row.kind==="total"||(row.value!=="Não registrado"&&(row.kind!=="discount"||Number(orderItems.financial.discount_amount||0)>0))).map(row=>'<div class="financial-row '+esc(row.kind)+'"><span>'+esc(row.label)+'</span><strong>'+esc(row.value)+'</strong></div>').join("")+'</div>'+(orderItems.financial.no_charge?'<p class="empty-items">Atendimento sem cobrança ao cliente.</p>':'');
  const customer='<div class="data-cols"><div>'+line("Cliente",d.customer_name)+line("CPF/CNPJ",documentMask(d.customer_document))+'</div><div>'+line("Telefone",phoneMask(d.customer_phone))+line("Cidade/UF",[d.customer_city,d.customer_state].filter(Boolean).join("/"),false)+'</div></div>';
  const accessories=String(d.accessories??"").trim();
  const hasAccessories=Boolean(accessories)&&!/^(?:[-–—]+|n[aã]o|nenhum(?:a)?(?:\s+acess[oó]rios?)?|sem\s+acess[oó]rios?|n[aã]o\s+informad[oa]|n[aã]o\s+possui(?:\s+acess[oó]rios?)?)\.?$/iu.test(accessories);
  const equipment='<div class="data-cols"><div>'+line("Equipamento",d.equipment_name)+line("Marca",d.equipment_brand)+'</div><div>'+line("Modelo",d.equipment_model)+line("Nº de série",d.serial_number)+(hasAccessories?line("Acessórios",accessories):"")+'</div></div>';
  const extraWarrantyRows=template.warranty_rows.split(/\r?\n/).map(row=>row.trim()).filter(Boolean).map(row=>{
    const [label,...parts]=row.split("|");
    return '<tr><td>'+esc(label.trim())+'</td><td>'+esc(parts.join("|").trim()||"—")+'</td></tr>';
  }).join("");
  const warranty='<table class="warranty-table"><thead><tr><th>Tipo de garantia</th><th>Prazo / Condição</th></tr></thead><tbody>'+
    '<tr><td>'+esc(cert.warranty_option_label||"Garantia do equipamento")+'</td><td>'+esc(cert.warranty_days)+' dias</td></tr>'+
    extraWarrantyRows+'</tbody></table>'+
    '<div class="warranty-feature"><span>'+mark("shield")+(isCoveredReturn?' Prazo original preservado:':' Garantia aplicada neste atendimento:')+'</span><strong>'+esc(cert.warranty_days)+' dias</strong></div>';
  const bullets=(content:string,className:string)=>'<ul class="'+className+'">'+content.split(/\r?\n/).map(t=>t.trim()).filter(Boolean).map(t=>'<li>'+esc(t)+'</li>').join("")+'</ul>';
  const covered=bullets(template.coverage,"coverage");
  const excluded=bullets(template.exclusions,"exclusions");
  const logoText=company.logoUrl?"":'<span class="brand-sub">'+esc(template.brand_subtitle)+'</span>';
  const content=[
    '<div class="top-deco" aria-hidden="true"></div><div class="shield-watermark" aria-hidden="true">◆</div>',
    '<div class="masthead"><div class="mast-brand">'+logo+logoText+'</div></div>',
    '<div class="headline"><h1>'+esc(template.title)+'</h1></div>',
    template.show_seal?'<div class="certificate-seal"><div class="ribbon-tails" aria-hidden="true"></div><div class="round-seal"><div class="stars">★ ★ ★</div>'+mark("shield")+'<strong>'+sealText+'</strong><small>Certificado</small><div class="stars">★ ★ ★</div></div></div>':'',
    '<div class="metadata">'+metric("file","Nº do Certificado",code)+metric("clipboard","OS vinculada",String(d.os_number||"—"))+metric("calendar","Data de emissão",new Intl.DateTimeFormat("pt-BR",{timeZone:"America/Sao_Paulo"}).format(new Date(cert.issued_at)))+metric("calendar","Validade até",br(cert.expires_at))+'</div>',
    ...(isCoveredReturn?[section(d.return_classification==="courtesy"?"RETORNO DE CORTESIA":"RETORNO EM GARANTIA","shield",
      '<p>Atendimento vinculado à OS '+esc(d.original_os_number)+'. O certificado deste retorno mantém o prazo de cobertura da OS original, até '+esc(br(cert.expires_at))+'. A emissão deste documento não reinicia o prazo de garantia.</p>')]:[]),
    section("DADOS DO CLIENTE","user",customer),
    section("DADOS DO EQUIPAMENTO","screen",equipment),
    section(template.section_services,"tool",services),
    ...(orderItems.products.length?[section(template.section_products,"clipboard",products)]:[]),
    section("VALORES DO ATENDIMENTO","clipboard",financial),
    section("MODALIDADE E PRAZO DA GARANTIA","shield",warranty),
    '<div class="terms-grid"><div>'+section(template.section_coverage,"approved",covered)+'</div><div>'+section(template.section_exclusions,"excluded",excluded)+'</div></div>',
    ...(template.show_signatures?[section("VALIDAÇÃO E ASSINATURAS","pen",'<div class="sign-row"><div class="sign-field"><i></i><strong>'+esc(template.technician_label)+'</strong></div><div class="sign-field"><i></i><strong>'+esc(template.client_label)+'</strong></div></div>')]:[]),
    '<div class="contact"><span>'+esc(company.name||d.organization_name)+'</span><span>'+esc([company.phone,company.email].filter(Boolean).join(" · "))+'</span>'+(template.footer_slogan?'<em>'+esc(template.footer_slogan)+'</em>':'')+'</div>',
    '<p class="bottom-notice">'+esc(template.legal_notice)+' Identificação: '+esc(code)+'.</p>',
    '<div class="bottom-deco" aria-hidden="true"></div>'
  ].join("\n");
  const css="\n@page{size:A4;margin:0}\n*{box-sizing:border-box}\nhtml,body{margin:0;padding:0;color:#142d52;background:#eaf0f6;font-family:Arial,Helvetica,sans-serif}\n.page{position:relative;width:210mm;min-height:297mm;margin:0 auto;overflow:hidden;background:white;border:1.1mm solid #053568;padding:5.8mm 6mm 5mm;box-shadow:0 15px 45px #13284724;isolation:isolate}\n.page:before{content:\"\";position:absolute;inset:1.2mm;border:0.3mm solid #80a9d7;pointer-events:none;z-index:0}\n.page>*{position:relative;z-index:1}\n.top-deco{position:absolute;top:0;left:0;width:47mm;height:5mm;background:linear-gradient(140deg,#05284f 0%,#1766aa 72%,#cf9a47 73%,#ffe5a8 78%,transparent 79%);transform:skewY(-20deg);transform-origin:0 0;z-index:3}\n.bottom-deco{position:absolute;right:0;bottom:0;width:45mm;height:5.5mm;background:linear-gradient(140deg,transparent 20%,#ffdc8f 21%,#c89443 30%,#063363 35%,#165b9c 100%);transform:skewY(-17deg);transform-origin:100% 100%;z-index:3}\n.shield-watermark{position:absolute;top:95mm;left:66mm;color:#0d64a5;opacity:.025;font-size:150pt;transform:rotate(40deg);z-index:0}\n.masthead{height:30mm;display:grid;grid-template-columns:minmax(0,1fr);align-items:center;gap:4mm;padding:2mm 3mm 0}\n.mast-brand{max-width:93mm}\n.brand-logo{display:block;max-height:25mm;max-width:93mm;width:auto;object-fit:contain;object-position:left center}\n.brand-fallback{display:flex;gap:2mm;align-items:center}\n.brand-symbol{font:bold 34pt Arial;color:#1179c3;font-style:italic;line-height:1}\n.brand-fallback small{display:block;color:#10639e;font-size:12pt;line-height:1.2}\n.brand-fallback strong{display:block;font-size:26pt;line-height:1.05;color:#0b376c;letter-spacing:-1pt}\n.brand-sub{display:block;font-size:6.4pt;letter-spacing:.12em;color:#3f6891;margin-top:1mm}\n.headline{height:23mm;padding-top:3.1mm;text-align:center}\n.headline h1{font-family:Georgia,'Times New Roman',serif;font-size:24.5pt;line-height:1.1;color:#092f67;font-weight:bold;letter-spacing:.1mm;margin:0}\n.headline p{font-size:8.4pt;color:#435a78;margin:1.5mm 0 0}\n.certificate-seal{position:absolute;top:34mm;right:6.4mm;width:36mm;height:40mm;z-index:8;pointer-events:none}\n.round-seal{height:34mm;width:34mm;position:absolute;top:0;right:0;background:#092f5b;color:#ffcf7a;border:2.5mm double #e9b65e;outline:.6mm solid #ba8332;border-radius:50%;box-shadow:0 0 0 1mm #f8d98f,0 2mm 4mm #14395f48;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;font-family:Georgia,'Times New Roman',serif}\n.round-seal svg{width:7mm;height:7mm;color:#f9cf79}\n.round-seal strong{font-size:9pt;line-height:1.15}.round-seal small{font-size:5.8pt;color:#fff5e2;margin-top:.9mm}\n.stars{font-size:6pt;letter-spacing:.6mm;line-height:1.3}\n.ribbon-tails{position:absolute;right:5mm;top:26mm;width:25mm;height:17mm;background:linear-gradient(90deg,#064078 45%,#d09e50 47%,#f0c97f 52%,#052d5a 55%);clip-path:polygon(0 0,100% 0,100% 100%,70% 77%,50% 100%,27% 77%,0 100%)}\n.metadata{height:15.2mm;display:grid;grid-template-columns:1.25fr .95fr 1fr 1.15fr;align-items:center;padding:2.4mm 2mm;background:linear-gradient(100deg,#fff,#f2f8ff);border:1px solid #a6c5e5;border-radius:2mm;margin-bottom:2.6mm}\n.metric{display:flex;align-items:center;gap:2mm;border-right:1px solid #cbdbee;min-width:0;padding:0 1.4mm}\n.metric:last-child{border-right:0;padding-right:13mm}\n.metric svg{width:5.4mm;height:5.4mm;color:#0c4a86;flex-shrink:0}\n.metric small{display:block;color:#415473;font-size:6.1pt;margin-bottom:1mm}\n.metric strong{display:block;color:#0c2d5c;font-size:8.6pt;white-space:nowrap}\n.block{margin:2.5mm 0 0;break-inside:avoid}\n.ribbon{height:6.8mm;display:flex;align-items:center;gap:2mm;padding:0 3mm 0 1.6mm;color:#fff;width:max-content;max-width:100%;background:linear-gradient(100deg,#063464,#1780c7);border-radius:2mm 0 0 0;position:relative;margin-left:0}\n.ribbon:after{content:\"\";position:absolute;left:100%;top:0;width:7mm;height:100%;background:linear-gradient(100deg,#1680c6,#3da1dc);clip-path:polygon(0 0,100% 100%,0 100%)}\n.ribbon-icon{width:5.3mm;height:5.3mm;display:flex;align-items:center;justify-content:center}\n.ribbon-icon svg{width:4.5mm;height:4.5mm}\n.ribbon strong{font-family:Georgia,'Times New Roman',serif;font-size:9.8pt;letter-spacing:.025em;white-space:nowrap}\n.block-body{border:1px solid #b1cce8;border-radius:0 2mm 2mm 2mm;background:linear-gradient(110deg,#fff 50%,#f9fcff);padding:2.8mm 3.4mm}\n.data-cols{display:grid;grid-template-columns:1fr 1fr;gap:5mm}\n.data-cols>div+div{border-left:1px solid #b1c5dd;padding-left:5mm}\n.data-line{display:flex;align-items:baseline;gap:2mm;font-size:8.1pt;line-height:1.62;min-width:0}\n.data-line span{width:29%;flex-shrink:0;color:#49627c}\n.data-line b{font-weight:700;color:#14253c;overflow-wrap:anywhere}\n.solution{display:flex;align-items:center;gap:6mm;background:#eaf5ff;border-radius:1.5mm;padding:2.7mm 3mm;margin:-1.2mm -1.6mm}\n.solution svg{width:10mm;height:10mm;flex-shrink:0;color:#0e4483}\n.solution p{font-size:8pt;line-height:1.45;margin:0;color:#1d2f48;white-space:pre-wrap}\n.warranty-table{width:100%;border-collapse:collapse;font-size:7.9pt;border:1px solid #b9cee3}\n.warranty-table th{background:#dae8f6;color:#213d5e;text-align:left;font-size:7.6pt;padding:1.5mm 2mm}\n.warranty-table td{padding:1.55mm 2mm;border-top:1px solid #b9cee3;vertical-align:top}\n.warranty-table tr:nth-child(2){background:#f1f6fb}\n.warranty-table td:first-child,.warranty-table th:first-child{width:49%;border-right:1px solid #b9cee3}\n.warranty-feature{display:flex;justify-content:space-between;align-items:center;background:#dcefff;border:1px solid #b5d9f6;padding:2.1mm 4mm;border-radius:1.7mm;margin-top:2mm;color:#0a3567;font-size:8.2pt;font-weight:bold}\n.warranty-feature span{display:flex;align-items:center;gap:4mm}\n.warranty-feature svg{height:5mm;width:5mm}\n.warranty-feature strong{font-size:12pt}\n.terms-grid{display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-top:.5mm}\n.terms-grid .block-body{min-height:36mm;padding:3mm 2.6mm}\n.terms-grid .ribbon{height:6.1mm}\n.terms-grid .ribbon strong{font-size:8.3pt}\n.terms-grid .ribbon-icon svg{height:4mm;width:4mm}\n.terms-grid ul{font-size:7.2pt;line-height:1.34;margin:0;padding-left:4.2mm;color:#273d55}\n.terms-grid li{padding-left:.6mm;margin-bottom:1.6mm}\n.coverage li::marker{color:#06854d}\n.exclusions li::marker{color:#c04734}\n.sign-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6mm;padding:5.5mm 0 1mm;align-items:end}\n.sign-field{text-align:center;display:flex;flex-direction:column;gap:.7mm;font-size:7pt}\n.sign-field i{height:5mm;border-bottom:1px solid #7990aa}\n.sign-field strong{font-size:7.2pt}.sign-field small{color:#64748b;font-size:6.3pt}\n.stamp-field{height:16mm;border:1px dashed #b8c6d8;color:#6e7e94;text-align:center;display:flex;align-items:start;justify-content:center;padding-top:2mm;font-size:6.8pt}\n.contact{display:flex;justify-content:space-between;align-items:center;gap:2mm;padding:2.3mm 1mm 0;margin-top:2mm;border-top:1px solid #d1dfec;color:#0e396a;font-size:7.4pt}\n.contact em{font-family:Georgia,serif;color:#295187;font-size:7.5pt}\n.bottom-notice{font-size:6.3pt;color:#6d7f93;text-align:center;margin:2mm 0 0}\n@media screen{body{padding:14px}}\n@media print{html,body{background:#fff}.page{height:297mm;min-height:297mm;box-shadow:none;-webkit-print-color-adjust:exact;print-color-adjust:exact}}\n\n/* V2: reservar áreas reais para selo e marca, sem sobreposição com textos. */\n.masthead{height:26mm;grid-template-columns:minmax(0,1fr);gap:3mm;padding:1.2mm 2mm 0}\n.mast-brand{width:100%;max-width:91mm;overflow:visible}\n.brand-lockup{display:flex;align-items:center;gap:2mm;max-width:88mm;min-height:15mm}\n.brand-logo{display:block;height:auto;width:auto;max-height:15.5mm;max-width:23mm;object-fit:contain;object-position:left center;flex-shrink:0}\n.brand-wordmark{display:flex;flex-direction:column;min-width:0;line-height:1.08}\n.brand-wordmark small{font-size:9pt;letter-spacing:.015em;color:#1767a7;font-weight:500}\n.brand-wordmark strong{font-size:21pt;line-height:1.05;color:#0b376b;font-weight:800;letter-spacing:-.4pt;white-space:nowrap}\n.brand-wordmark span{font-size:5.5pt;letter-spacing:.15em;color:#376c9d;margin-top:1mm;white-space:nowrap}\n.brand-fallback strong{font-size:20pt}\n.headline{height:19mm;padding:1.5mm 35mm 0 1.4mm;text-align:center}\n.headline h1{font-size:20.5pt;letter-spacing:-.08mm;white-space:nowrap}\n.headline p{font-size:7.5pt;letter-spacing:-.05pt;white-space:nowrap}\n.certificate-seal{top:25.8mm;right:7.6mm;width:30mm;height:32mm;z-index:8}\n.round-seal{width:28.5mm;height:28.5mm;border-width:2mm;box-shadow:0 0 0 .6mm #f9d98f,0 1mm 2mm #14395f33}\n.round-seal strong{font-size:7.6pt}.round-seal small{font-size:5pt}\n.round-seal svg{width:5.2mm;height:5.2mm}\n.ribbon-tails{top:22mm;right:4mm;width:21mm;height:9mm}\n.stars{font-size:5.4pt;letter-spacing:.35mm}\n.metadata{height:13.5mm;padding:1.6mm 2mm;margin-bottom:1.6mm}\n.metric:last-child{padding-right:1.4mm}\n.metric small{font-size:5.9pt;margin-bottom:.7mm}\n.metric strong{font-size:8.1pt}\n.block{margin-top:1.75mm}\n.ribbon{height:5.8mm;padding:0 2.7mm 0 1.6mm}\n.ribbon strong{font-size:9pt}\n.ribbon-icon{width:4.7mm;height:4.7mm}\n.ribbon-icon svg{width:4mm;height:4mm}\n.block-body{padding:2mm 3mm}\n.data-line{font-size:7.8pt;line-height:1.48}\n.solution{margin:-.4mm -.6mm;padding:2mm 2.5mm;gap:4mm;min-height:12mm}\n.solution svg{width:9mm;height:9mm;stroke-width:2.35;overflow:visible}\n.solution p{font-size:7.8pt;line-height:1.4;max-height:17mm;overflow:hidden}\n.warranty-table{font-size:7.6pt}\n.warranty-table td{padding:1.2mm 1.8mm}\n.warranty-table th{padding:1.2mm 1.8mm}\n.warranty-feature{padding:1.8mm 3mm;margin-top:1.5mm}\n.warranty-feature strong{font-size:11pt}\n.terms-grid{gap:3.5mm;margin-top:0}\n.terms-grid .block{margin-top:1.5mm}\n.terms-grid .block-body{min-height:0;padding:2.6mm 2.6mm;min-height:33mm}\n.terms-grid .ribbon{background:linear-gradient(95deg,#f0f7ff,#dceeff);color:#123c70;height:6mm;margin-left:1.3mm;border-radius:0}\n.terms-grid .ribbon:after{background:linear-gradient(95deg,#dceeff,#fff)}\n.terms-grid .ribbon strong{font-size:8.5pt}\n.terms-grid .ribbon-icon{width:7.4mm;height:7.4mm;margin-left:-3mm;margin-right:1mm;background:#07864c;color:#fff;border-radius:50%;box-shadow:0 1px 2px #1234;z-index:2}\n.terms-grid>div:nth-child(2) .ribbon-icon{background:#dc1e35}\n.terms-grid .ribbon-icon svg{width:5.4mm;height:5.4mm;stroke-width:3}\n.terms-grid ul{font-size:7pt;line-height:1.31;padding-left:4.3mm}\n.terms-grid li{margin-bottom:1.2mm}\n.sign-row{padding:2.2mm 0 .5mm;gap:4mm}\n.sign-field i{height:3.5mm}\n.sign-field{font-size:6.6pt}\n.stamp-field{height:12.5mm}\n.contact{margin-top:1mm;padding-top:1.5mm;font-size:7pt}\n.bottom-notice{font-size:6pt;line-height:1.3;margin:1mm 0 0}\n/* Evitar a última seção ser cortada pelo tamanho fixo do papel. */\n@media print{\n  @page{size:A4;margin:0}\n  .page{height:297mm;min-height:297mm;max-height:297mm;overflow:hidden;padding-bottom:4.8mm}\n  .block,.terms-grid,.sign-row,.contact{break-inside:avoid;page-break-inside:avoid}\n}\n\n/* Espaço vertical exclusivo para o selo: nenhum dado da linha de informações é encoberto. */\n.metadata{margin-top:9mm}\n@media print{.metadata{margin-top:9mm}}\n\n/* Rodapé sempre dentro dos limites físicos da folha A4, inclusive no PDF. */\n.page{padding-bottom:21mm}\n.contact{position:absolute;left:7mm;right:7mm;bottom:9.5mm;margin:0;padding-top:1.5mm;min-height:6mm}\n.bottom-notice{position:absolute;left:7mm;right:7mm;bottom:4.2mm;line-height:1.3;margin:0}\n@media print{.page{padding-bottom:21mm}.contact{bottom:9.5mm}.bottom-notice{bottom:4.2mm}}\n";
  const extraCss="\n.headline{height:15mm;padding:3mm 0 0;text-align:center}.headline h1{font-size:20.5pt;text-align:center;white-space:normal;line-height:1.1}.headline p{display:none}\n.certificate-seal{top:7mm;right:7.6mm;width:29mm;height:32mm}.masthead{grid-template-columns:minmax(0,1fr);gap:3mm}.metadata{margin-top:4mm}\n.sign-row{grid-template-columns:1fr 1fr;gap:12mm}.stamp-field{display:none}\n.certificate-items{list-style:none;margin:0;padding:0}.certificate-items li{display:flex;flex-wrap:wrap;align-items:baseline;gap:1.5mm 4mm;padding:1.5mm .8mm;border-bottom:1px solid #e4eef8;font-size:8.2pt}.certificate-items li:last-child{border-bottom:0}.certificate-items li strong{color:#203c5f;flex:1}.certificate-items li span{font-size:7pt;color:#4a617b}.certificate-items li small{display:block;flex-basis:100%;font-size:7pt;color:#566a84;white-space:pre-wrap}.empty-items{font-size:8pt;margin:0;color:#64748b}\n";
  // Os títulos eram renderizados com a linha-base abaixo da faixa azul no PDF.
  // Usar altura real, line-height explícito e leve correção óptica evita cortes.
  const ribbonLegibilityCss = `\n
    .ribbon{height:7mm;min-height:7mm;align-items:center;overflow:visible;padding-top:0;padding-bottom:0}
    .ribbon strong{display:block;font-family:Georgia,'Times New Roman',serif;font-size:9pt;line-height:1.3;position:relative;top:-.5mm;white-space:nowrap}
    .ribbon-icon{align-self:center;display:flex;align-items:center;justify-content:center}
    .terms-grid .ribbon{height:7mm;min-height:7mm}
    .terms-grid .ribbon strong{font-size:8.3pt;line-height:1.35;top:-.45mm}
    @media print{.ribbon,.terms-grid .ribbon{height:7mm;min-height:7mm}}
  `;
  const printOverflowCss="\n@media print{.page.certificate-overflow{height:auto;max-height:none;min-height:297mm;overflow:visible;padding-bottom:10mm}.page.certificate-overflow .contact,.page.certificate-overflow .bottom-notice{position:relative;left:auto;right:auto;bottom:auto;margin-top:2mm}}\n";
  const financialCss=`.item-price{white-space:nowrap;font-size:8pt;color:#203c5f}.financial-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1mm 5mm;font-size:8pt}.financial-row{display:flex;justify-content:space-between;align-items:baseline;gap:2mm}.financial-row strong{white-space:nowrap}.financial-row.discount{color:#a22626}.financial-row.total{grid-column:1/-1;border-top:1px solid #b1cce8;padding-top:1mm;font-size:9pt;color:#076648}.financial-row.total:only-child{border:0;padding:0}.page.certificate-overflow{height:auto;max-height:none;min-height:297mm;overflow:visible;padding-bottom:10mm}.page.certificate-overflow .contact,.page.certificate-overflow .bottom-notice{position:relative;left:auto;right:auto;bottom:auto;margin-top:2mm}.certificate-overflow .block{break-inside:avoid}.certificate-overflow .certificate-items li{break-inside:avoid}`;
  // Compact vertical spacing without reducing type sizes or removing terms.
  const fitCss=`
    .page,.page.certificate-overflow{height:auto;min-height:296mm;max-height:none;overflow:visible;padding-bottom:5mm;display:flex;flex-direction:column}
    .page>*{flex-shrink:0}
    .masthead{height:24mm}.headline{height:13mm}.metadata{margin-top:2mm;margin-bottom:1mm}
    .block{margin-top:1.5mm}.block-body{padding-top:1.6mm;padding-bottom:1.6mm}
    .terms-grid .block-body{min-height:0;padding-top:2mm;padding-bottom:2mm}
    .terms-grid li{margin-bottom:.85mm}
    .page .contact,.page.certificate-overflow .contact{position:relative;left:auto;right:auto;bottom:auto;margin-top:auto;padding-top:1.4mm;min-height:0}
    .page .bottom-notice,.page.certificate-overflow .bottom-notice{position:relative;left:auto;right:auto;bottom:auto;margin:1mm 0 0}
    @media print{
      html,body{padding:0;margin:0}
      .page,.page.certificate-overflow{min-height:296mm;height:auto;max-height:none;overflow:visible;box-shadow:none;zoom:var(--certificate-print-scale,1)}
      .page.certificate-overflow{display:block;zoom:1}
      .page.certificate-overflow .contact{margin-top:2mm}
    }
  `;
  return ('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Certificado de Garantia - '+esc(String(d.os_number||'OS'))+'</title><style>'+css+extraCss+printOverflowCss+ribbonLegibilityCss+financialCss+fitCss+'</style></head><body><article class="page">'+content+'</article><script>window.addEventListener("load",function(){setTimeout(function(){var p=document.querySelector(".page");if(p){var r=p.getBoundingClientRect(),limit=r.width*296/210,scale=Math.min(1,limit/r.height);if(scale>=0.87){p.style.setProperty("--certificate-print-scale",String(scale))}else{p.classList.add("certificate-overflow")}}window.focus();window.print()},450)});</script></body></html>');
}

/** A impressão e o envio usam o mesmo conteúdo e os mesmos dados congelados. */
export async function printWarrantyCertificate(cert:WarrantyCertificate,popup?:Window|null) {
 const win=popup||window.open("","_blank","width=960,height=830");
 if(!win)throw new Error("Permita janelas de impressão no navegador.");
 try {
   const html=await buildWarrantyCertificateHtml(cert);
   win.document.open();win.document.write(html);win.document.close();
 } catch(e){win.close();throw e;}
}

/** PDF para anexar pelo SAC Digital; nome baseado apenas na OS. */
export async function createWarrantyCertificatePdfFile(cert:WarrantyCertificate,osNumber:string):Promise<File> {
 const html=await buildWarrantyCertificateHtml(cert);
 const parsed=new DOMParser().parseFromString(html,"text/html");
 const page=parsed.querySelector(".page");
 if(!page)throw new Error("Não foi possível preparar o conteúdo do certificado.");
 const root=document.createElement("div");
 const style=document.createElement("style");
 style.textContent=parsed.head.querySelector("style")?.textContent||"";
 const printablePage=page.cloneNode(true) as HTMLElement;
 root.append(style,printablePage);
 const html2pdf=(await import("html2pdf.js")).default;
 const safeNumber=String(osNumber||"OS").replace(/[^a-z0-9_-]/gi,"");
 const options={
   margin:0,
   filename:"Certificado de Garantia - "+safeNumber+".pdf",
   html2canvas:{scale:2,useCORS:true,logging:false},
   jsPDF:{unit:"mm",format:"a4",orientation:"portrait"},
   pagebreak:{mode:[] as string[]}
 };
 // Capture the entire certificate before pagination. html2pdf otherwise slices
 // off any excess pixels, even when the second page contains only the border.
 const worker=html2pdf().set(options).from(root);
 let canvas:HTMLCanvasElement;
 let ratio:number;
 try {
   canvas=await worker.toCanvas().get("canvas");
   const pageSize=await worker.get("pageSize");
   ratio=pageSize.inner.ratio;
 } finally {
   const overlay=await worker.get("overlay");
   overlay?.remove();
 }
 const fit=warrantyA4CanvasFit(canvas.width,canvas.height,ratio);
 let blob:Blob;
 if(fit) {
   const sheet=document.createElement("canvas");
   sheet.width=canvas.width;
   sheet.height=fit.height;
   const context=sheet.getContext("2d");
   if(!context)throw new Error("Não foi possível preparar a folha A4.");
   context.fillStyle="#fff";
   context.fillRect(0,0,sheet.width,sheet.height);
   context.drawImage(canvas,fit.x,0,fit.drawWidth,fit.drawHeight);
   blob=await html2pdf().set(options).from(sheet,"canvas").outputPdf("blob") as Blob;
 } else {
   // Long custom terms or many items must stay readable, never be truncated.
   printablePage.classList.add("certificate-overflow");
   blob=await html2pdf().set({...options,pagebreak:{mode:["css","legacy"]}}).from(root).outputPdf("blob") as Blob;
 }
 return new File([blob],"Certificado de Garantia - "+safeNumber+".pdf",{type:"application/pdf"});
}

