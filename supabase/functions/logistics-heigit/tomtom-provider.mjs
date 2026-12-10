import {parseAddress} from "./geocoding.mjs";
const fold=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const same=(a,b)=>Boolean(fold(a)&&fold(a)===fold(b));
const street=s=>fold(s).replace(/^rod /,"rodovia ").replace(/^r /,"rua ").replace(/^av /,"avenida ").replace(/^estr /,"estrada ");
const zip=s=>String(s??"").replace(/\D/g,"");
const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=-74&&p[0]<=-28&&p[1]>=-34&&p[1]<=6;
export function tomtomVariants(address){
 const a=parseAddress(address);
 return [...new Set([address,[a.street,a.house,a.city,a.uf,"Brasil"].filter(Boolean).join(", ")].filter(s=>s.length>=8))];
}
export function classifyTomTom(address,result){
 const a=parseAddress(address),p=result?.address??{},point=[result?.position?.lon,result?.position?.lat];
 if(!valid(point)||p.countryCode!=="BR"||!a.city||!a.region||!a.street)return null;
 const city=[p.municipality,p.localName].some(v=>same(v,a.city));
 const region=[p.countrySubdivision,p.countrySubdivisionName,p.countrySubdivisionCode].some(v=>same(v,a.uf)||same(v,a.region)||same(v,"BR-"+a.uf));
 if(!city||!region||!street(p.streetName)||street(p.streetName)!==street(a.street))return null;
 const buildingMatch=result.type==="Point Address"&&Boolean(a.house)&&same(p.streetNumber,a.house);
 const postalMismatch=Boolean(a.cep&&p.postalCode&&zip(a.cep)!==zip(p.postalCode));
 const exact=buildingMatch&&!postalMismatch;
 return {latitude:point[1],longitude:point[0],label:String(p.freeformAddress??"").slice(0,250),provider:"tomtom",exact,approximate:!exact,buildingMatch,postalMismatch,matchedPostalCode:String(p.postalCode??""),confidence:exact?1:buildingMatch?.8:.5};
}
async function request(path,params,{key,reserve,fetcher=fetch},endpoint){
 if(!key)throw Error("key_missing");
 if(!await reserve(endpoint))throw Error("quota_reached");
 const qs=new URLSearchParams({...params,key});
 let response;
 try{response=await fetcher("https://api.tomtom.com"+path+"?"+qs,{signal:AbortSignal.timeout(12000),redirect:"error"});}catch{throw Error("provider_transport");}
 if(!response.ok)throw Error(response.status===429?"quota_reached":[401,403].includes(response.status)?"provider_key_rejected":"provider_unavailable");
 try{return await response.json();}catch{throw Error("provider_invalid_response");}
}
export async function tomtomGeocode(address,options){
 const candidates=new Map();
 const a=parseAddress(address);
 const attempts=tomtomVariants(address).map(variant=>({path:"/search/2/geocode/"+encodeURIComponent(variant)+".json",params:{countrySet:"BR",limit:"5",language:"pt-BR"}}));
 if(a.street&&a.house&&a.city&&a.region){
  const base={countryCode:"BR",streetName:a.street,streetNumber:a.house,municipality:a.city,countrySubdivision:a.region,limit:"5",language:"pt-BR"};
  attempts.unshift({path:"/search/2/structuredGeocode.json",params:{...base,...(a.cep?{postalCode:a.cep}:{}),...(a.neighbourhood?{municipalitySubdivision:a.neighbourhood}:{})}});
  attempts.push({path:"/search/2/structuredGeocode.json",params:base});
 }
 for(const attempt of attempts){
  const data=await request(attempt.path,attempt.params,options,"geocode");
  if(!Array.isArray(data.results))throw Error("provider_invalid_response");
  for(const row of data.results){
   const candidate=classifyTomTom(address,row);
   if(candidate){const id=candidate.latitude+","+candidate.longitude;const old=candidates.get(id);if(!old||candidate.exact&&!old.exact||candidate.buildingMatch&&!old.buildingMatch)candidates.set(id,candidate);}
  }
  if([...candidates.values()].some(c=>c.exact))break;
 }
 return [...candidates.values()].sort((a,b)=>Number(b.exact)-Number(a.exact)||Number(b.buildingMatch)-Number(a.buildingMatch));
}
export function normalizeTomTomRoute(data,pointCount){
 const route=data?.routes?.[0],legs=route?.legs;
 if(!Array.isArray(legs)||legs.length!==pointCount-1)throw Error("invalid_route");
 const geometry=[],way_points=[0];let distance_m=0,duration_s=0;
 for(const leg of legs){
  const line=leg.points?.map(p=>[p.longitude,p.latitude]);
  const distance=leg.summary?.lengthInMeters,seconds=leg.summary?.travelTimeInSeconds;
  if(!Array.isArray(line)||line.length<2||!line.every(valid)||!Number.isFinite(distance)||distance<0||!Number.isFinite(seconds)||seconds<0)throw Error("invalid_route");
  if(geometry.length){
   const last=geometry.at(-1),first=line[0];
   if(Math.abs(last[0]-first[0])>0.00001||Math.abs(last[1]-first[1])>0.00001)throw Error("invalid_route");
   geometry.push(...line.slice(1));
  }else geometry.push(...line);
  way_points.push(geometry.length-1);distance_m+=distance;duration_s+=seconds;
 }
 if(geometry.length>100000)throw Error("invalid_route");
 return {geometry,way_points,distance_m,duration_s,provider:"tomtom",attribution:"© TomTom",license:"TomTom"};
}
export async function tomtomRoute(points,options){
 if(!Array.isArray(points)||points.length<2||points.length>32||!points.every(valid))throw Error("invalid_coordinates");
 const locations=points.map(p=>p[1]+","+p[0]).join(":");
 const data=await request("/routing/1/calculateRoute/"+locations+"/json",{travelMode:"car",routeType:"fastest",traffic:"false",computeBestOrder:"false",routeRepresentation:"polyline"},options,"directions");
 return normalizeTomTomRoute(data,points.length);
}
