// Explicit map pins are distinct from a map viewport center.
const hosts=new Set(["google.com","www.google.com","maps.google.com","google.com.br","www.google.com.br","maps.google.com.br"]);
const numericPair=/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/;
const point=(lat,lon,kind)=>{const latitude=Number(lat),longitude=Number(lon);return Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180?{latitude,longitude,kind}:null;};
const pair=(raw,kind)=>{const m=String(raw??"").trim().match(numericPair);return m?point(m[1],m[2],kind):null;};
export function googleMapsUrl(raw){
 const value=String(raw??"").trim();
 if(!value||value.length>8192)return null;
 try{
  const url=new URL(/^https?:\/\//i.test(value)?value:"https://"+value);
  if(url.protocol!=="https:"||url.username||url.password||url.port)return null;
  const short=(url.hostname==="maps.app.goo.gl"&&/^\/[A-Za-z0-9_-]{4,128}\/?$/.test(url.pathname))||(url.hostname==="goo.gl"&&/^\/maps\/[A-Za-z0-9_-]{4,128}\/?$/.test(url.pathname));
  if(short)return {url,short:true};
  if(!hosts.has(url.hostname)||!(url.pathname==="/maps"||url.pathname.startsWith("/maps/")||(url.hostname.startsWith("maps.google.")&&url.pathname==="/")))return null;
  return {url,short:false};
 }catch{return null;}
}
export function parseGoogleMapsPoint(raw,{allowViewport=false}={}){
 const direct=pair(raw,"coordinates");if(direct)return direct;
 const parsed=googleMapsUrl(raw);if(!parsed||parsed.short)return null;
 const {url}=parsed;
 // Route links can contain several different places, so never guess a stop.
 if(/\/maps\/dir(?:\/|$)/.test(url.pathname))return null;
 const target=pair(url.searchParams.get("query")??url.searchParams.get("q"),"pin");if(target)return target;
 let href;try{href=decodeURIComponent(url.href);}catch{href=url.href;}
 const pin=href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=[!/?&#]|$)/);
 if(pin)return point(pin[1],pin[2],"pin");
 const search=url.pathname.match(/\/maps\/(?:search|place)\/([^/]+)/);
 if(search){try{const p=pair(decodeURIComponent(search[1]),"pin");if(p)return p;}catch{}}
 // @ is a viewport, not a verified pin. Only expose it in an explicit adjustment.
 const center=href.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,|\/|$)/);
 return allowViewport&&center?point(center[1],center[2],"viewport"):null;
}
export async function resolveGoogleMapsPoint(raw,fetcher=fetch){
 let parsed=googleMapsUrl(raw);
 if(!parsed)throw new Error("invalid_maps_link");
 for(let i=0;i<4;i++){
  if(!parsed.short){const p=parseGoogleMapsPoint(parsed.url.href,{allowViewport:true});if(!p)throw new Error("maps_point_missing");return p;}
  // Never fetch a user-controlled destination or forward auth, cookies, query or fragments.
  const url=parsed.url;url.search="";url.hash="";
  let response;
  try{response=await fetcher(url.href,{method:"GET",redirect:"manual",credentials:"omit",signal:AbortSignal.timeout(3500)});}catch{throw new Error("maps_link_unavailable");}
  const location=response.headers.get("location");await response.body?.cancel().catch(()=>{});
  if(![301,302,303,307,308].includes(response.status)||!location)throw new Error("maps_link_unavailable");
  let next;try{next=new URL(location,url).href;}catch{throw new Error("invalid_maps_link");}
  parsed=googleMapsUrl(next);if(!parsed)throw new Error("invalid_maps_link");
 }
 throw new Error("maps_link_unavailable");
}
