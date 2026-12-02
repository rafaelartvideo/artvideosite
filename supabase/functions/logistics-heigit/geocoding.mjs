const fold=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const same=(a,b)=>Boolean(fold(a)&&fold(a)===fold(b));
const contains=(a,b)=>Boolean(fold(b)&&(" "+fold(a)+" ").includes(" "+fold(b)+" "));
const zip=s=>String(s??"").replace(/\D/g,"");
const states={AC:"Acre",AL:"Alagoas",AP:"Amapá",AM:"Amazonas",BA:"Bahia",CE:"Ceará",DF:"Distrito Federal",ES:"Espírito Santo",GO:"Goiás",MA:"Maranhão",MT:"Mato Grosso",MS:"Mato Grosso do Sul",MG:"Minas Gerais",PA:"Pará",PB:"Paraíba",PR:"Paraná",PE:"Pernambuco",PI:"Piauí",RJ:"Rio de Janeiro",RN:"Rio Grande do Norte",RS:"Rio Grande do Sul",RO:"Rondônia",RR:"Roraima",SC:"Santa Catarina",SP:"São Paulo",SE:"Sergipe",TO:"Tocantins"};
export function parseAddress(input){
 const cep=input.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)??"";
 const parts=input.replace(/\b\d{5}-?\d{3}\b/g,"").split(",").map(s=>s.trim()).filter(Boolean);
 if(/^(brasil|brazil|br)$/i.test(parts.at(-1)??""))parts.pop();
 const uf=String(parts.at(-1)??"").toUpperCase();
 const region=states[uf];if(region)parts.pop();
 const city=region&&parts.length>=2?parts.pop():"";
 const street=parts.shift()??"";
 const house=/^\d+[a-z]?$/i.test(parts[0]??"")?parts.shift():"";
 const neighbourhood=parts.join(", ");
 return {cep,street,house,city,uf:region?uf:"",region:region??"",neighbourhood};
}
export function searchVariants(address){
 const a=parseAddress(address);
 if(!a.city||!a.region)return [{text:address,"boundary.country":"BR",size:"5"}];
 const street=[a.street,a.house].filter(Boolean).join(" ");
 const text=[street,a.neighbourhood,a.city,a.region,a.cep,"Brasil"].filter(Boolean).join(", ");
 const simplified=[street,a.neighbourhood,a.city,a.region,"Brasil"].filter(Boolean).join(", ");
 const structured={address:street,locality:a.city,region:a.region,country:"Brasil","boundary.country":"BR",size:"5"};
 if(a.neighbourhood)structured.neighbourhood=a.neighbourhood;
 if(a.cep)structured.postalcode=a.cep;
 return [{text,"boundary.country":"BR",size:"5"},structured,{text:simplified,"boundary.country":"BR",size:"5"}];
}
export function classifyCandidate(address,p){
 const a=parseAddress(address),label=p.label??"",confidence=Number(p.confidence??0);
 if(!a.street||!a.city||!Number.isFinite(confidence)||confidence<.5)return {exact:false,approximate:false};
 const streetMatch=same(p.street,a.street)||contains(p.street,a.street)||contains(label,a.street);
 const cityMatch=[p.locality,p.localadmin,p.county,p.borough].some(v=>same(v,a.city))||contains(label,a.city);
 const regionMatch=!p.region&&!p.region_a||same(p.region,a.region)||same(p.region_a,a.uf)||contains(label,a.region);
 const postalMatch=!p.postalcode||!a.cep||zip(p.postalcode)===zip(a.cep);
 const streetLayer=["address","street","venue"].includes(p.layer);
 const approximate=streetLayer&&streetMatch&&cityMatch&&regionMatch;
 const exact=Boolean(approximate&&postalMatch&&a.house&&p.layer==="address"&&same(p.housenumber,a.house)&&confidence>=.8&&p.match_type!=="fallback");
 return {exact,approximate:approximate&&!exact};
}
