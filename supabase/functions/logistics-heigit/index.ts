import {googleMapsUrl,resolveGoogleMapsPoint} from "../_shared/google-maps-point.mjs";
import {createClient} from "npm:@supabase/supabase-js@2.112.3";
import {searchVariants,classifyCandidate,geoapifyQuery,classifyGeoapifyCandidate,classifyGeoapifyFallback} from "./geocoding.mjs";
import {tomtomGeocode,tomtomRoute} from "./tomtom-provider.mjs";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const uuid=(x:unknown)=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
function envKey(old:string,modern:string){const v=Deno.env.get(old);if(v)return v;try{const keys=JSON.parse(Deno.env.get(modern)||"{}");return String(keys.default||Object.values(keys)[0]||"");}catch{return "";}}
type Coord=[number,number];
const coordinate=(p:unknown):p is Coord=>Array.isArray(p)&&p.length===2&&p.every(v=>typeof v==="number"&&Number.isFinite(v))&&p[0]>=-180&&p[0]<=180&&p[1]>=-90&&p[1]<=90;
const brazil=(p:unknown):p is Coord=>coordinate(p)&&p[0]>=-74&&p[0]<=-28&&p[1]>=-34&&p[1]<=6;
const coords=(p:unknown,min=1,max=32):p is Coord[]=>Array.isArray(p)&&p.length>=min&&p.length<=max&&p.every(brazil);
const plain=(s:unknown,max=250)=>typeof s==="string"&&s.trim().length>=5&&s.length<=max&&!/[\r\n<>]/.test(s)&&!/(https?:\/\/|@)/i.test(s);
const base="https://api.heigit.org";
const endpoints={directions:"/openrouteservice/v2/directions/driving-car/geojson",matrix:"/openrouteservice/v2/matrix/driving-car",snap:"/openrouteservice/v2/snap/driving-car",optimization:"/vroom/v0",geocode:"/pelias/v1/search"};
type Endpoint=keyof typeof endpoints;
class ProviderError extends Error{constructor(public code:string,public status:number=502,public upstreamStatus?:number,public upstreamCode?:number){super(code);}}
async function provider(endpoint:Endpoint,key:string,admin:ReturnType<typeof createClient>,body?:unknown,params?:URLSearchParams,structured=false){
 const reservation=await admin.rpc("reserve_logistics_ors_quota",{p_endpoint:endpoint});
 if(reservation.error)throw new ProviderError("quota_unavailable",503);
 if(reservation.data!==true)throw new ProviderError("quota_reached",429);
 const url=new URL(base+endpoints[endpoint]+(endpoint==="geocode"&&structured?"/structured":""));if(params)url.search=params.toString();
 let response:Response;
 try{response=await fetch(url,{method:params?"GET":"POST",headers:{"Authorization":key,"Content-Type":"application/json; charset=utf-8","Accept":endpoint==="directions"?"application/geo+json, application/json":"application/json"},body:params?undefined:JSON.stringify(body),signal:AbortSignal.timeout(endpoint==="geocode"?5000:15000),redirect:"error"});}
 catch(e){console.warn(JSON.stringify({event:"heigit_provider_transport",endpoint,kind:e instanceof Error?e.name:"unknown"}));throw new ProviderError(e instanceof Error&&["TimeoutError","AbortError"].includes(e.name)?"provider_timeout":"provider_transport",503);}
 if(!response.ok){
  let upstreamCode:number|undefined;
  try{const data=await response.json();const n=data?.error?.code;if(typeof n==="number"&&Number.isSafeInteger(n))upstreamCode=n;}catch{}
  console.warn(JSON.stringify({event:"heigit_provider_error",endpoint,status:response.status,upstreamCode}));
  const code=response.status===429?"quota_reached":response.status===401||response.status===403?"provider_key_rejected":upstreamCode===2010?"point_not_routable":upstreamCode===2009?"route_not_found":response.status===400||response.status===422?"provider_invalid_request":response.status===404?"provider_endpoint_not_found":"provider_unavailable";
  throw new ProviderError(code,response.status===429?429:502,response.status,upstreamCode);
 }
 try{return await response.json();}catch{console.warn(JSON.stringify({event:"heigit_provider_invalid_response",endpoint,status:response.status}));throw new ProviderError("provider_invalid_response",502,response.status);}
}
type GeocodeCandidate={latitude:number;longitude:number;label:string;confidence:number;exact:boolean;approximate:boolean;provider?:"geoapify"|"heigit";buildingMatch?:boolean;postalMismatch?:boolean;matchedPostalCode?:string};
async function geoapify(address:string,key:string,admin:ReturnType<typeof createClient>,variant:"structured"|"without_postcode"|"street"|"postal"="structured"):Promise<GeocodeCandidate[]>{
 // Share the existing atomic, conservative geocoding quota (2400/day, 80/minute).
 const reservation=await admin.rpc("reserve_logistics_ors_quota",{p_endpoint:"geocode"});
 if(reservation.error)throw new ProviderError("quota_unavailable",503);
 if(reservation.data!==true)throw new ProviderError("quota_reached",429);
 const params=new URLSearchParams({...geoapifyQuery(address,variant),apiKey:key});
 if(variant==="without_postcode"){params.delete("postcode");if(params.has("text"))params.set("text",address.replace(/\b\d{5}-?\d{3}\b/g,"").replace(/,\s*$/,"").trim());}
 let response:Response;
 try{response=await fetch("https://api.geoapify.com/v1/geocode/search?"+params,{signal:AbortSignal.timeout(8000),redirect:"error"});}
 catch(e){console.warn(JSON.stringify({event:"geoapify_transport",kind:e instanceof Error?e.name:"unknown"}));throw new ProviderError(e instanceof Error&&["TimeoutError","AbortError"].includes(e.name)?"provider_timeout":"provider_transport",503);}
 if(!response.ok){
  console.warn(JSON.stringify({event:"geoapify_provider_error",status:response.status}));
  throw new ProviderError(response.status===429?"geoapify_quota":response.status===401||response.status===403?"geoapify_key_rejected":"provider_unavailable",502,response.status);
 }
 const data=await response.json();
 const candidates:GeocodeCandidate[]=[];
 for(const p of (Array.isArray(data?.results)?data.results:[]).slice(0,5)){
  if(!brazil([p.lon,p.lat]))continue;
  const quality=variant==="street"||variant==="postal"?classifyGeoapifyFallback(address,p,variant):classifyGeoapifyCandidate(address,p);
  if(!quality)continue;
  candidates.push({latitude:p.lat,longitude:p.lon,label:String(p.formatted??"").slice(0,250),provider:"geoapify",...quality});
 }
 console.info(JSON.stringify({event:"logistics_geoapify_candidates",variant,raw:Array.isArray(data?.results)?data.results.length:0,accepted:candidates.length}));
 return candidates.sort((a,b)=>Number(b.exact)-Number(a.exact)||Number(b.buildingMatch??false)-Number(a.buildingMatch??false)||b.confidence-a.confidence);
}
const fail=(code:string,status=400)=>json({success:false,code},status);
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return fail("method",405);
 const bearer=req.headers.get("Authorization")??"",url=Deno.env.get("SUPABASE_URL")??"",pub=envKey("SUPABASE_ANON_KEY","SUPABASE_PUBLISHABLE_KEYS"),secret=envKey("SUPABASE_SERVICE_ROLE_KEY","SUPABASE_SECRET_KEYS");
 if(!bearer.startsWith("Bearer ")||!url||!pub||!secret)return fail("unauthorized",401);
 try{
  const raw=await req.text();if(raw.length>24000)return fail("payload_too_large",413);
  let input;try{input=JSON.parse(raw);}catch{return fail("invalid_json");}
  const org=input?.organization_id,action=input?.action;
  if(!uuid(org)||!["status","test","geocode","directions","optimization","matrix","snap","journey_directions","map_config","resolve_maps_link"].includes(action))return fail("invalid_request");
  const scoped=createClient(url,pub,{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});
  const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
  const auth=await scoped.auth.getUser();if(auth.error||!auth.data.user)return fail("unauthorized",401);
  const perms=await scoped.rpc("my_organization_permissions",{p_organization_id:org});
  const keys=new Set((Array.isArray(perms.data)?perms.data:[]).map((p:Record<string,unknown>)=>String(p.permission_key??"")));
  const manager=keys.has("field_tracking.view")&&keys.has("field_tracking.manage");
  if(perms.error||(!manager&&!(action==="journey_directions"&&keys.has("field_tracking.share"))&&!(action==="map_config"&&(keys.has("field_tracking.view")||keys.has("field_tracking.share")))))return fail("forbidden",403);
  const module=await admin.from("organization_modules").select("is_enabled").eq("organization_id",org).eq("module_key","field_tracking").maybeSingle();
  if(module.error||module.data?.is_enabled!==true)return fail("forbidden",403);
  if(action==="resolve_maps_link"){
   if(typeof input.link!=="string"||!googleMapsUrl(input.link)?.short)return fail("invalid_maps_link");
   const reserved=await admin.rpc("reserve_logistics_ors_quota",{p_endpoint:"geocode"});
   if(reserved.error)return fail("quota_unavailable",503);
   if(reserved.data!==true)return fail("quota_reached",429);
   try{return json({success:true,point:await resolveGoogleMapsPoint(input.link)});}
   catch(e){const code=e instanceof Error?e.message:"maps_link_unavailable";return fail(["invalid_maps_link","maps_point_missing","maps_link_unavailable"].includes(code)?code:"maps_link_unavailable",422);}
  }
  const key=Deno.env.get("ORS_API_KEY")?.trim()??"";
  // Explicit operational approval after checking provider terms/LGPD. Never send
  // actual customer addresses or live GPS merely because a key exists.
  const approved=Deno.env.get("ORS_LOGISTICS_ENABLED")==="true";
  const geoKey=Deno.env.get("GEOAPIFY_API_KEY")?.trim()??"";
  const tomtomKey=Deno.env.get("TOMTOM_API_KEY")?.trim()??"";
  const mapKey=Deno.env.get("TOMTOM_MAP_API_KEY")?.trim()??"";
  const useTomTom=input.map_provider==="tomtom";
  const tomtomReady=Boolean(tomtomKey&&mapKey);
  const tomtomOptions={key:tomtomKey,reserve:async(endpoint:string)=>{const q=await admin.rpc("reserve_logistics_ors_quota",{p_endpoint:endpoint});if(q.error)throw new ProviderError("quota_unavailable",503);return q.data===true;}};
  const tomtomCall=async<T>(fn:()=>Promise<T>):Promise<T>=>{try{return await fn();}catch(e){if(e instanceof ProviderError)throw e;const code=e instanceof Error?e.message:"provider_unavailable";const safe=["key_missing","quota_reached","provider_key_rejected","provider_transport","provider_invalid_response","invalid_route","invalid_coordinates","provider_unavailable"].includes(code)?code:"provider_unavailable";throw new ProviderError(safe,safe==="quota_reached"?429:502);}};
  if(action==="map_config")return json({success:true,provider:useTomTom&&tomtomReady?"tomtom":"osm",mapKey:useTomTom&&tomtomReady?mapKey:undefined});
  if(action==="status")return json({success:true,optimizationEnabled:Boolean(key&&approved),configured:useTomTom?tomtomReady:Boolean(key),enabled:useTomTom?tomtomReady:Boolean(key&&approved),geocodingProvider:useTomTom?"tomtom":geoKey?"geoapify":"heigit"});
  if(useTomTom&&["test","geocode","directions","journey_directions"].includes(action)&&!tomtomReady)return fail("key_missing",503);
  if(useTomTom&&action==="test"){
   const out=await tomtomCall(()=>tomtomRoute([[-37.045,-10.911],[-37.052,-10.921]],tomtomOptions));
   return json({success:true,connected:Number.isFinite(out.distance_m),provider:"tomtom"});
  }
  if(useTomTom&&action==="geocode"){
   if(!plain(input.address))return fail("invalid_address");
   const candidates=await tomtomCall(()=>tomtomGeocode(String(input.address).trim(),tomtomOptions));
   return json({success:true,candidates:candidates.slice(0,5)});
  }
  if(!key&&!(useTomTom&&["directions","journey_directions"].includes(action)))return fail("key_missing",503);
  if(action==="test"){
   // Two fixed public landmarks, never real customer data.
   const out=await provider("directions",key,admin,{coordinates:[[8.681495,49.41461],[8.686507,49.41943]]});
   const summary=out?.features?.[0]?.properties?.summary;
   return json({success:true,connected:Number.isFinite(summary?.distance)&&Number.isFinite(summary?.duration)});
  }
  if(!approved&&!(useTomTom&&["directions","journey_directions"].includes(action)))return fail("approval_required",403);
  if(action==="geocode"){
   if(!plain(input.address))return fail("invalid_address");
   const address=String(input.address).trim();
   const candidates:GeocodeCandidate[]=[];
   let lastError:unknown,successful=false;
   if(geoKey){
    // Preserve the complete street, house and municipality. Retry once
    // without the postcode when the first lookup fails or finds no building.
    const variants:("structured"|"without_postcode"|"street"|"postal")[]=["structured","without_postcode","street","postal"];
    for(const variant of variants){
     if((variant==="without_postcode"||variant==="postal")&&!/\b\d{5}-?\d{3}\b/.test(address))continue;
     if((variant==="street"||variant==="postal")&&candidates.length)break;
     try{
      const primary=await geoapify(address,geoKey,admin,variant);
      successful=true;
      for(const p of primary)if(!candidates.some(c=>c.latitude===p.latitude&&c.longitude===p.longitude&&c.exact===p.exact))candidates.push(p);
      console.info(JSON.stringify({event:"logistics_geoapify_result",variant,count:primary.length,exact:primary.some(c=>c.exact),postalMismatch:primary.some(c=>c.buildingMatch&&c.postalMismatch)}));
      if(primary.some(c=>c.exact||c.buildingMatch&&c.postalMismatch)||((variant==="street"||variant==="postal")&&primary.length))return json({success:true,candidates:primary.slice(0,5)});
     }catch(e){
      lastError=e;
      if(e instanceof ProviderError&&["quota_reached","quota_unavailable"].includes(e.code))throw e;
      if(e instanceof ProviderError&&["geoapify_quota","geoapify_key_rejected"].includes(e.code))break;
     }
    }
   }
   for(const variant of searchVariants(address).slice(0,geoKey?1:3)){
    try{
     const data=await provider("geocode",key,admin,undefined,new URLSearchParams(variant as Record<string,string>),!Object.hasOwn(variant,"text"));
     successful=true;
     for(const f of (Array.isArray(data?.features)?data.features:[]).slice(0,5)){
      const p=f?.properties??{},c=f?.geometry?.coordinates;
      if(!brazil(c)||typeof p.label!=="string")continue;
      const quality=classifyCandidate(address,p);
      if(!quality.exact&&!quality.approximate)continue;
      const candidate={latitude:c[1],longitude:c[0],label:p.label.slice(0,250),confidence:Number(p.confidence),provider:"heigit" as const,...quality};
      if(!candidates.some(x=>x.latitude===candidate.latitude&&x.longitude===candidate.longitude&&x.exact===candidate.exact))candidates.push(candidate);
     }
     if(candidates.some(c=>c.exact))break;
    }catch(e){lastError=e;if(e instanceof ProviderError&&["quota_reached","provider_key_rejected","quota_unavailable"].includes(e.code))break;}
   }
   if(!successful&&lastError)throw lastError;
   if(!candidates.length&&lastError instanceof ProviderError&&["provider_timeout","provider_transport"].includes(lastError.code))throw lastError;
   candidates.sort((a,b)=>Number(b.exact)-Number(a.exact)||Number(b.buildingMatch??false)-Number(a.buildingMatch??false)||b.confidence-a.confidence);
   return json({success:true,candidates:candidates.slice(0,5)});
  }
  if(action==="directions"||action==="journey_directions"){
   let routeCoordinates:unknown=input.coordinates;
   if(action==="journey_directions"){
    if(!uuid(input.shift_id)||!uuid(input.plan_id))return fail("invalid_request");
    // Read with the caller's JWT. Existing route-plan RLS grants only the
    // organization manager or assigned driver access to this plan.
    const result=await scoped.from("logistics_route_plans").select("id,origin_lat,origin_lon,return_to_origin,destination,stops").eq("organization_id",org).eq("shift_id",input.shift_id).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
    const p=result.data;if(result.error||!p||p.id!==input.plan_id)return fail("forbidden",403);
    const origin=[p.origin_lon,p.origin_lat];const final=p.destination?.mode==="address"?[p.destination.longitude,p.destination.latitude]:p.return_to_origin?origin:null;
    routeCoordinates=[origin,...(p.stops??[]).map((s:any)=>[s.longitude,s.latitude]),...(final?[final]:[])];
   }
   if(!coords(routeCoordinates,2,32))return fail("invalid_coordinates");
   if(useTomTom)return json({success:true,...await tomtomCall(()=>tomtomRoute(routeCoordinates,tomtomOptions))});
   const data=await provider("directions",key,admin,{coordinates:routeCoordinates,instructions:false});
   const f=data?.features?.[0],summary=f?.properties?.summary,geometry=f?.geometry?.coordinates;
   if(!Array.isArray(geometry)||geometry.length<2||geometry.length>100000||!geometry.every(coordinate)||!Number.isFinite(summary?.distance)||!Number.isFinite(summary?.duration))return fail("invalid_route",502);
   return json({success:true,geometry,distance_m:summary.distance,duration_s:summary.duration,attribution:"© openrouteservice by HeiGIT | © OpenStreetMap contributors",license:"CC BY-SA 4.0"});
  }
  if(action==="matrix"){
   if(!coords(input.coordinates,2,31))return fail("invalid_coordinates");
   const data=await provider("matrix",key,admin,{locations:input.coordinates,metrics:["distance","duration"]});
   return json({success:true,distances:data.distances,durations:data.durations});
  }
  if(action==="snap"){
   if(!coords(input.coordinates,1,30))return fail("invalid_coordinates");
   const data=await provider("snap",key,admin,{locations:input.coordinates,radius:100});
   return json({success:true,locations:data.locations??[]});
  }
  if(action==="optimization"){
   const jobs=input.jobs,start=input.start,departure=input.departure,back=input.return_to_origin,end=input.end;
   if(!brazil(start)||(end!=null&&!brazil(end))||!Number.isSafeInteger(departure)||departure<0||departure>4102444800||typeof back!=="boolean"||!Array.isArray(jobs)||jobs.length<2||jobs.length>30)return fail("invalid_optimization");
   if(!jobs.every((j:any)=>brazil(j.location)&&Number.isInteger(j.service)&&j.service>=60&&j.service<=10800&&Array.isArray(j.window)&&j.window.length===2&&j.window.every(Number.isSafeInteger)&&j.window[1]>j.window[0]&&j.window[0]>=departure-86400&&j.window[1]<=departure+604800))return fail("invalid_windows");
   const vehicle={id:1,profile:"driving-car",start,...(end?{end}:back?{end:start}:{}),time_window:[departure,departure+86400]};
   const data=await provider("optimization",key,admin,{jobs:jobs.map((j:any,i:number)=>({id:i+1,location:j.location,service:j.service,time_windows:[j.window]})),vehicles:[vehicle]});
   const order=(data?.routes?.[0]?.steps??[]).filter((s:any)=>s.type==="job").map((s:any)=>Number(s.id??s.job)-1);
   if((data?.unassigned??[]).length||order.length!==jobs.length||new Set(order).size!==jobs.length||order.some((i:number)=>!Number.isInteger(i)||i<0||i>=jobs.length))return fail("no_feasible_route",422);
   return json({success:true,order});
  }
  return fail("invalid_request");
 }catch(e){return e instanceof ProviderError?json({success:false,code:e.code,upstream_status:e.upstreamStatus,upstream_code:e.upstreamCode},e.status):fail("integration_unavailable",503);}
});
