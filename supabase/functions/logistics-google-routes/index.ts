import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-supabase-api-version","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validPoint=(latitude:unknown,longitude:unknown)=>typeof latitude==="number"&&Number.isFinite(latitude)&&Math.abs(latitude)<=90&&typeof longitude==="number"&&Number.isFinite(longitude)&&Math.abs(longitude)<=180;
const waypoint=(latitude:number,longitude:number)=>({location:{latLng:{latitude,longitude}}});
const seconds=(value:unknown)=>typeof value==="string"&&/^\d+(\.\d+)?s$/.test(value)?Number(value.slice(0,-1)):NaN;

Deno.serve(async(request:Request)=>{
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(request.method!=="POST")return reply({error:"Método inválido."},405);
  const token=request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if(!token)return reply({error:"Sessão necessária."},401);
  const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!anon||!service)return reply({error:"Serviço indisponível."},503);
  try{
    const user=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false},global:{headers:{Authorization:"Bearer "+token}}});
    const {data:auth,error:authError}=await user.auth.getUser(token);
    if(authError||!auth.user)return reply({error:"Sessão inválida."},401);
    const body=await request.json();
    if(!body||typeof body.organizationId!=="string"||typeof body.planId!=="string"||!uuid.test(body.organizationId)||!uuid.test(body.planId))return reply({error:"Selecione uma rota salva."},400);
    // Read exclusively with caller credentials; RLS requires map view AND management.
    const {data:plan,error}=await user.from("logistics_route_plans").select("shift_id,origin_lat,origin_lon,return_to_origin,stops").eq("organization_id",body.organizationId).eq("id",body.planId).maybeSingle();
    if(error||!plan)return reply({error:"Rota indisponível ou sem acesso."},404);
    const {data:shift}=await user.from("logistics_shifts").select("id").eq("organization_id",body.organizationId).eq("id",plan.shift_id).is("ended_at",null).maybeSingle();
    if(!shift)return reply({error:"A jornada precisa estar aberta."},409);
    const stops=plan.stops;
    if(!Array.isArray(stops)||stops.length<1||stops.length>10||!validPoint(plan.origin_lat,plan.origin_lon)||stops.some(s=>!s||!uuid.test(s.id)||!validPoint(s.latitude,s.longitude)))return reply({error:"O cálculo Google aceita de 1 a 10 paradas por versão."},400);
    const ids=stops.map(s=>s.id);
    if(new Set(ids).size!==ids.length)return reply({error:"Paradas repetidas."},400);
    const {data:jobs,error:jobsError}=await user.from("logistics_jobs").select("id").eq("organization_id",body.organizationId).eq("shift_id",plan.shift_id).in("id",ids).in("status",["assigned","loaded"]);
    if(jobsError||jobs?.length!==ids.length)return reply({error:"A rota mudou. Salve uma nova versão."},409);
    const key=Deno.env.get("GOOGLE_ROUTES_API_KEY");
    if(!key)return reply({error:"Google Routes ainda não configurado. Use os links de navegação."},503);
    // Separate service-role client only for atomic quota accounting, never for reading plan data.
    const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:reserved,error:quotaError}=await admin.rpc("reserve_logistics_google_request",{p_organization_id:body.organizationId});
    if(quotaError)return reply({error:"Controle de consumo indisponível."},503);
    if(reserved!==true)return reply({error:"Limite diário de cálculos atingido."},429);
    const origin=waypoint(plan.origin_lat,plan.origin_lon);
    const points=stops.map(s=>waypoint(s.latitude,s.longitude));
    const destination=plan.return_to_origin?origin:points.pop();
    // No names, addresses, order numbers or identifiers sent to Google.
    const response=await fetch("https://routes.googleapis.com/directions/v2:computeRoutes",{
      method:"POST",headers:{"Content-Type":"application/json","X-Goog-Api-Key":key,"X-Goog-FieldMask":"routes.distanceMeters,routes.duration,routes.legs.distanceMeters,routes.legs.duration"},
      body:JSON.stringify({origin,destination,intermediates:points,travelMode:"DRIVE",routingPreference:"TRAFFIC_UNAWARE",computeAlternativeRoutes:false}),
      signal:AbortSignal.timeout(12000)
    });
    if(!response.ok)return reply({error:"Não foi possível calcular a rota no Google."},502);
    const result=await response.json(),route=result.routes?.[0];
    const duration=seconds(route?.duration);
    const legs=route?.legs;
    const validDistance=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
    if(!validDistance(route?.distanceMeters)||!Number.isFinite(duration)||!Array.isArray(legs)||legs.length!==stops.length+(plan.return_to_origin?1:0)||legs.some(l=>!validDistance(l.distanceMeters)||!Number.isFinite(seconds(l.duration))))return reply({error:"Resposta de rota incompleta."},502);
    return reply({distanceMeters:route.distanceMeters,durationSeconds:duration,legs:legs.map(l=>({distanceMeters:l.distanceMeters,durationSeconds:seconds(l.duration)})),source:"Google Maps",traffic:"unaware"});
  }catch{return reply({error:"Não foi possível calcular a rota."},502);}
});
