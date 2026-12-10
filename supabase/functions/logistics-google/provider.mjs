// Server-only adapter. Not active until Google map rendering and storage rules are integrated.
import {parseAddress} from "../logistics-heigit/geocoding.mjs";
const fold=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const street=v=>fold(v).replace(/^rod /,"rodovia ").replace(/^r /,"rua ").replace(/^av /,"avenida ").replace(/^estr /,"estrada ");
const same=(a,b)=>Boolean(fold(a)&&fold(a)===fold(b));
const zip=v=>String(v??"").replace(/\D/g,"");
const inBrazil=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=-74&&p[0]<=-28&&p[1]>=-34&&p[1]<=6;
const component=(r,type,short=false)=>r.address_components?.find(c=>c.types?.includes(type))?.[short?"short_name":"long_name"]??"";
export function googleAddressVariants(address){
 const a=parseAddress(address);
 const variants=[address+", Brasil"];
 if(a.street&&a.house&&a.city&&a.uf)variants.push([a.street,a.house,a.city,a.uf,"Brasil"].join(", "));
 return [...new Set(variants)];
}
export function classifyGoogleAddress(address,result){
 const a=parseAddress(address);
 const location=result?.geometry?.location;
 const point=[location?.lng,location?.lat];
 if(!inBrazil(point)||component(result,"country",true)!=="BR"||!a.city||!a.uf||!a.street)return null;
 const cityMatch=["locality","administrative_area_level_2"].some(t=>same(component(result,t),a.city));
 const stateMatch=same(component(result,"administrative_area_level_1",true),a.uf);
 if(!cityMatch||!stateMatch||!street(component(result,"route"))||street(component(result,"route"))!==street(a.street))return null;
 const buildingMatch=Boolean(a.house&&same(component(result,"street_number"),a.house));
 const rooftop=result.geometry.location_type==="ROOFTOP";
 const postalMismatch=Boolean(a.cep&&component(result,"postal_code")&&zip(a.cep)!==zip(component(result,"postal_code")));
 const exact=buildingMatch&&rooftop&&!result.partial_match&&!postalMismatch;
 return {latitude:point[1],longitude:point[0],label:String(result.formatted_address??"").slice(0,250),placeId:String(result.place_id??""),provider:"google",buildingMatch,postalMismatch,exact,approximate:!exact,confidence:exact?1:.5};
}
async function request(url,options,fetcher){
 let response;
 try{response=await fetcher(url,{...options,signal:AbortSignal.timeout(12000),redirect:"error"});}
 catch{throw new Error("google_transport");}
 if(!response.ok)throw new Error(response.status===429?"google_quota":response.status===403?"google_denied":"google_http");
 try{return await response.json();}catch{throw new Error("google_invalid_response");}
}
export async function googleGeocode(address,{key,reserve,fetcher=fetch}){
 if(!key)throw new Error("google_key_missing");
 const candidates=new Map();
 for(const variant of googleAddressVariants(address)){
  if(!await reserve("geocode"))throw new Error("google_quota");
  const params=new URLSearchParams({address:variant,components:"country:BR",language:"pt-BR",region:"br",key});
  const data=await request("https://maps.googleapis.com/maps/api/geocode/json?"+params,{},fetcher);
  if(data.status==="ZERO_RESULTS")continue;
  if(data.status!=="OK")throw new Error(data.status==="OVER_QUERY_LIMIT"||data.status==="OVER_DAILY_LIMIT"?"google_quota":"google_denied");
  for(const row of (data.results??[]).slice(0,5)){
   const c=classifyGoogleAddress(address,row);
   if(c){const id=c.placeId||c.latitude+","+c.longitude;const prior=candidates.get(id);if(!prior||c.exact&&!prior.exact)candidates.set(id,c);}
  }
  if([...candidates.values()].some(c=>c.exact))break;
 }
 return [...candidates.values()].sort((a,b)=>Number(b.exact)-Number(a.exact)||Number(b.buildingMatch)-Number(a.buildingMatch));
}
export function decodeGooglePolyline(encoded){
 if(typeof encoded!=="string"||encoded.length>2000000)throw new Error("google_invalid_polyline");
 const path=[];let i=0,lat=0,lng=0;
 const read=()=>{let value=0,shift=0,b;do{if(i>=encoded.length||shift>30)throw new Error("google_invalid_polyline");b=encoded.charCodeAt(i++)-63;if(b<0||b>63)throw new Error("google_invalid_polyline");value|=(b&31)<<shift;shift+=5;}while(b>=32);return value&1?~(value>>1):value>>1;};
 while(i<encoded.length){lat+=read();lng+=read();const p=[lng/1e5,lat/1e5];if(!inBrazil(p))throw new Error("google_invalid_polyline");path.push(p);}
 if(path.length<2)throw new Error("google_invalid_polyline");return path;
}
const waypoint=p=>({location:{latLng:{latitude:p[1],longitude:p[0]}}});
const duration=v=>typeof v==="string"&&/^\d+(?:\.\d+)?s$/.test(v)?Number(v.slice(0,-1)):NaN;
/** Ordered stopovers, up to 10 intermediates per request. Return is the last leg when configured. */
export async function googleRoute(points,{key,reserve,fetcher=fetch}){
 if(!key)throw new Error("google_key_missing");
 if(!Array.isArray(points)||points.length<2||points.length>32||!points.every(inBrazil))throw new Error("invalid_coordinates");
 const legs=[];let distance_m=0,duration_s=0;
 for(let start=0;start<points.length-1;start+=11){
  const batch=points.slice(start,start+12);
  if(!await reserve("directions"))throw new Error("google_quota");
  const data=await request("https://routes.googleapis.com/directions/v2:computeRoutes",{method:"POST",headers:{"Content-Type":"application/json","X-Goog-Api-Key":key,"X-Goog-FieldMask":"routes.legs.distanceMeters,routes.legs.duration,routes.legs.polyline.encodedPolyline"},body:JSON.stringify({origin:waypoint(batch[0]),destination:waypoint(batch.at(-1)),intermediates:batch.slice(1,-1).map(waypoint),travelMode:"DRIVE",routingPreference:"TRAFFIC_UNAWARE",languageCode:"pt-BR",units:"METRIC",polylineQuality:"HIGH_QUALITY"})},fetcher);
  const result=data.routes?.[0]?.legs;
  if(!Array.isArray(result)||result.length!==batch.length-1)throw new Error("google_invalid_route");
  for(const leg of result){
   const meters=leg.distanceMeters,seconds=duration(leg.duration);
   if(!Number.isFinite(meters)||meters<0||!Number.isFinite(seconds)||seconds<0)throw new Error("google_invalid_route");
   legs.push({geometry:decodeGooglePolyline(leg.polyline?.encodedPolyline),distance_m:meters,duration_s:seconds});
   distance_m+=meters;duration_s+=seconds;
  }
 }
 return {provider:"google",legs,distance_m,duration_s};
}
