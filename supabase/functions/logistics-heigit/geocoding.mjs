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
 const positivePostal=Boolean(a.cep&&p.postalcode&&zip(p.postalcode)===zip(a.cep));
 const positiveNeighbourhood=Boolean(a.neighbourhood&&([p.neighbourhood,p.borough].some(v=>same(v,a.neighbourhood))||contains(label,a.neighbourhood)));
 const streetLayer=["address","street","venue"].includes(p.layer);
 const approximate=streetLayer&&streetMatch&&cityMatch&&regionMatch;
 const exact=Boolean(approximate&&postalMatch&&(!a.cep&&!a.neighbourhood||positivePostal||positiveNeighbourhood)&&a.house&&p.layer==="address"&&same(p.housenumber,a.house)&&confidence>=.8&&p.match_type!=="fallback");
 return {exact,approximate:approximate&&!exact};
}

/** Geoapify address lookup: use structured parameters when available, never mix them with text. */
export function geoapifyQuery(address,variant="structured"){
 const a=parseAddress(address);
 const base={format:"json",limit:"5",filter:"countrycode:br",lang:"pt"};
 if(!a.street||!a.city||!a.region)return {...base,text:address};
 if(variant==="full_text")return {...base,text:[a.street,a.house,a.neighbourhood,a.city,a.region,a.cep,"Brasil"].filter(Boolean).join(", ")};
 if(variant==="street")return {...base,street:a.street,city:a.city,state:a.region,country:"Brazil"};
 if(variant==="postal")return {...base,postcode:a.cep,city:a.city,state:a.region,country:"Brazil"};
 return {...base,street:a.street,...(a.house?{housenumber:a.house}:{}),city:a.city,state:a.region,country:"Brazil",...(a.cep?{postcode:a.cep}:{})};
}
const normalizedStreet=s=>fold(s).replace(/^r /,"rua ").replace(/^av /,"avenida ").replace(/^trav /,"travessa ").replace(/^rod /,"rodovia ").replace(/^estr /,"estrada ");
/** A mismatching postal code never changes the customer's saved address or silently confirms a pin. */
export function classifyGeoapifyCandidate(address,p){
 const a=parseAddress(address),label=String(p.formatted??""),confidence=Number(p.rank?.confidence??0);
 if(!a.street||!a.city||!a.region||String(p.country_code??"").toLowerCase()!=="br"||!Number.isFinite(confidence)||confidence<.5)return null;
 const streetMatch=Boolean(normalizedStreet(p.street)&&normalizedStreet(p.street)===normalizedStreet(a.street));
 const cityMatch=[p.city,p.municipality,p.county].some(v=>same(v,a.city));
 const regionMatch=same(p.state_code,a.uf)||same(p.state,a.region);
 if(!streetMatch||!cityMatch||!regionMatch||!["building","street","amenity"].includes(p.result_type))return null;
 const postalMismatch=Boolean(a.cep&&p.postcode&&zip(p.postcode)!==zip(a.cep));
 const neighbourhoodMatch=Boolean(a.neighbourhood&&([p.suburb,p.district,p.neighbourhood,p.quarter].some(v=>same(v,a.neighbourhood))||contains(label,a.neighbourhood)));
 const buildingMatch=Boolean(a.house&&p.result_type==="building"&&same(p.housenumber,a.house)&&confidence>=.8&&Number(p.rank?.confidence_building_level??0)>=.8&&p.rank?.match_type==="full_match");
 // Reject a contradictory postal match unless the same actual building AND neighbourhood were found.
 if(postalMismatch&&!(buildingMatch&&neighbourhoodMatch))return null;
 if(a.house&&p.result_type==="building"&&p.housenumber&&!same(p.housenumber,a.house))return null;
 if(a.neighbourhood&&!p.postcode&&!neighbourhoodMatch)return null;
 const positivePostal=Boolean(a.cep&&p.postcode&&zip(a.cep)===zip(p.postcode));
 const exact=buildingMatch&&!postalMismatch&&(!a.cep&&!a.neighbourhood||positivePostal||neighbourhoodMatch);
 return {exact,approximate:!exact,buildingMatch,postalMismatch,matchedPostalCode:String(p.postcode??"").slice(0,12),confidence};
}

/** A fallback is never an exact building match. Require the same municipality and state. */
export function classifyGeoapifyFallback(address,p,variant){
 const a=parseAddress(address),confidence=Number(p.rank?.confidence??0);
 if(!a.city||!a.region||String(p.country_code??"").toLowerCase()!=="br"||!Number.isFinite(confidence)||confidence<.5)return null;
 if(![p.city,p.municipality,p.county].some(v=>same(v,a.city))||!(same(p.state_code,a.uf)||same(p.state,a.region)))return null;
 const postalMatch=Boolean(a.cep&&p.postcode&&zip(a.cep)===zip(p.postcode));
 const streetMatch=Boolean(normalizedStreet(p.street)&&normalizedStreet(p.street)===normalizedStreet(a.street));
 if(variant==="postal"?!postalMatch:!streetMatch||!["street","building","amenity"].includes(p.result_type))return null;
 return {exact:false,approximate:true,buildingMatch:false,postalMismatch:Boolean(a.cep&&p.postcode&&!postalMatch),matchedPostalCode:String(p.postcode??"").slice(0,12),confidence,precision:variant==="postal"?"postal":"street"};
}
