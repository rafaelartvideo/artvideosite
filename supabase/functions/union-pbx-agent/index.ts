import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import {attachCatalogAudio,syncDefaults,syncPreviews} from "../_shared/pbx-catalog-delivery.ts";
import { createHash } from "node:crypto";

type AgentAdmin = ReturnType<typeof createClient<any>>;

const respond = (data: Record<string, unknown>, status=200) =>
  new Response(JSON.stringify(data), {status, headers: {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));

type Recording = {id:string;organization_id:string;agent_id:string;event_id:string;scope:string;storage_path:string;status:string;expires_at:string;size_bytes:number;sha256:string;duration_seconds:number};
const ownRecording=(r:Recording|null|undefined,a:{id:string;organization_id:string}):r is Recording=>r!=null&&uuid.test(r.id)&&r.organization_id===a.organization_id&&r.agent_id===a.id&&r.storage_path===`${a.organization_id}/${r.id}.wav`;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isCallMode = (value: unknown) => value === 'both' || value === 'receive_only' || value === 'make_only';
const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
// Bounded prefix parsing and incremental hashing keep a long call out of memory.
async function verifyRecording(response:Response,r:Recording):Promise<boolean>{
  if(!response.ok||!response.body)throw Error('Recording unavailable');
  const reader=response.body.getReader(),hash=createHash('sha256'),prefix=new Uint8Array(4096);
  let count=0,prefixLength=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      count+=value.length;if(count>128000044||count>Number(r.size_bytes)){await reader.cancel();return false;}
      hash.update(value);const n=Math.min(value.length,prefix.length-prefixLength);prefix.set(value.subarray(0,n),prefixLength);prefixLength+=n;
    }
  }finally{reader.releaseLock();}
  if(count!==Number(r.size_bytes)||hash.digest('hex')!==r.sha256||prefixLength<44)return false;
  const view=new DataView(prefix.buffer),tag=(n:number)=>String.fromCharCode(...prefix.subarray(n,n+4));
  if(tag(0)!=='RIFF'||tag(8)!=='WAVE'||view.getUint32(4,true)+8!==count)return false;
  let offset=12,format=false;
  while(offset+8<=prefixLength){
    const kind=tag(offset),size=view.getUint32(offset+4,true),start=offset+8;
    if(kind==='fmt '){
      if(format||size<16||start+size>prefixLength)return false;
      format=view.getUint16(start,true)===1&&view.getUint16(start+2,true)===1&&view.getUint32(start+4,true)===8000&&view.getUint32(start+8,true)===16000&&view.getUint16(start+12,true)===2&&view.getUint16(start+14,true)===16;
      if(!format)return false;
    }
    if(kind==='data')return format&&size>0&&size%2===0&&start+size===count&&Math.abs(size/16000-Number(r.duration_seconds))<=1/8000;
    offset=start+size+(size%2);
  }
  return false;
}

// O PUT pode chegar sem que a confirmacao volte ao agente. Como o armazenamento recusa nova URL para um objeto
// existente, conferimos o que esta guardado: integro, concluimos; corrompido, removemos para o proximo envio.
// Falha de leitura nao apaga nada.
async function confirmStoredRecording(admin:AgentAdmin,agentId:string,r:Recording,url:string,key:string):Promise<boolean>{
  try{
    const stored=await fetch(`${url.replace(/\/$/,'')}/storage/v1/object/authenticated/pbx-call-recordings/${r.storage_path}`,{headers:{Authorization:`Bearer ${key}`,apikey:key},redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!await verifyRecording(stored,r)){await admin.storage.from('pbx-call-recordings').remove([r.storage_path]);return false;}
    const result=await admin.rpc('pbx_finish_recording_upload',{p_agent_id:agentId,p_recording_id:r.id});
    return !result.error&&result.data===true;
  }catch{return false;}
}

async function recordingTransfer(admin:AgentAdmin,agent:{id:string;organization_id:string},transfer:Record<string,unknown>,url:string,key:string,isPlatform=false){
  const reject=()=>respond({error:'Gravação não confirmada'},400);
  if(transfer.kind==='prepare'){
    const record=transfer.record as Record<string,unknown>;
    if(!record||typeof record!=='object'||Array.isArray(record)||typeof record.event_id!=='string'||record.event_id.length>240||!uuid.test(String(record.policy_revision))||!['internal','inbound','outbound'].includes(String(record.scope))||!Number.isSafeInteger(record.size_bytes)||Number(record.size_bytes)<44||Number(record.size_bytes)>128000044||!/^[a-f0-9]{64}$/.test(String(record.sha256))||typeof record.duration_seconds!=='number'||!Number.isFinite(record.duration_seconds)||record.duration_seconds<=0)return reject();
    const {data:r,error}=await admin.rpc('pbx_prepare_recording_upload',{p_agent_id:agent.id,p_record:{event_id:record.event_id,policy_revision:record.policy_revision,scope:record.scope,size_bytes:record.size_bytes,sha256:record.sha256,duration_seconds:record.duration_seconds}});
    // Sem espaço autorizado: não é falha. O arquivo continua na central e o envio é tentado depois.
    if(!error&&r&&['company','platform','revoked'].includes(r.blocked))return respond({accepted:false,blocked:r.blocked});
    if(error||!ownRecording(r,agent))return reject();
    if(r.status==='ready')return respond({accepted:true,already_ready:true,id:r.id,event_id:r.event_id,scope:r.scope});
    if(r.status!=='uploading'||Date.parse(r.expires_at)<=Date.now())return reject();
    const signed=await admin.storage.from('pbx-call-recordings').createSignedUploadUrl(r.storage_path,{upsert:false});
    if(signed.error||!signed.data?.signedUrl){
      if(await confirmStoredRecording(admin,agent.id,r,url,key))return respond({accepted:true,already_ready:true,id:r.id,event_id:r.event_id,scope:r.scope});
      console.error('PBX recording upload unavailable');
      return respond({error:'Envio indisponível'},503);
    }
    return respond({accepted:true,id:r.id,path:r.storage_path,signed_url:signed.data.signedUrl,event_id:r.event_id,scope:r.scope,sha256:r.sha256,size_bytes:r.size_bytes});
  }
  if(transfer.kind==='complete'){
    if(!uuid.test(String(transfer.recording_id)))return reject();
    // This capability-gated RPC precedes even metadata/Storage access. Generic
    // signed reports alone must never refresh or bypass recording admission.
    const capability=await admin.rpc('pbx_poll_recording_policy',{p_agent_id:agent.id});
    if(capability.error||!capability.data)return reject();
    const {data:r,error}=await admin.from('pbx_call_recordings').select('id,organization_id,agent_id,event_id,scope,storage_path,status,expires_at,size_bytes,sha256,duration_seconds').eq('agent_id',agent.id).eq('organization_id',agent.organization_id).eq('id',transfer.recording_id).maybeSingle();
    if(error||!ownRecording(r,agent)||Date.parse(r.expires_at)<=Date.now())return reject();
    if(r.status==='ready')return respond({accepted:true,id:r.id});
    if(r.status!=='uploading')return reject();
    let valid:boolean;
    try{valid=await verifyRecording(await fetch(`${url.replace(/\/$/,'')}/storage/v1/object/authenticated/pbx-call-recordings/${r.storage_path}`,{headers:{Authorization:`Bearer ${key}`,apikey:key},redirect:'error',signal:AbortSignal.timeout(20000)}),r);}catch{return respond({error:'Verificação indisponível'},503);}
    if(!valid){await admin.storage.from('pbx-call-recordings').remove([r.storage_path]);return reject();}
    const result=await admin.rpc('pbx_finish_recording_upload',{p_agent_id:agent.id,p_recording_id:r.id});
    if(result.error)return respond({error:'Gravação não confirmada'},503);
    return respond({accepted:result.data===true,id:r.id});
  }
  if(transfer.kind==='purge'){
    const claim=await admin.rpc('pbx_claim_recording_purge',{p_agent_id:agent.id});
    if(claim.error||!Array.isArray(claim.data)||claim.data.length>10)return reject();
    // Only the trusted platform admission can service global expired claims.
    // Partners remain restricted to their own org; bodies never supply paths.
    if(!claim.data.every((r:{id:string;storage_path:string;organization_id?:string})=>{
      const owner=isPlatform&&typeof r.organization_id==='string'&&uuid.test(r.organization_id)?r.organization_id:agent.organization_id;
      return uuid.test(r.id)&&r.storage_path===`${owner}/${r.id}.wav`;
    }))return reject();
    let acknowledged=0;
    for(const r of claim.data){const removed=await admin.storage.from('pbx-call-recordings').remove([r.storage_path]);if(removed.error)continue;
      const done=await admin.rpc('pbx_finish_recording_purge',{p_agent_id:agent.id,p_recording_id:r.id});if(!done.error&&done.data===true)acknowledged++;
    }
    await admin.rpc('pbx_note_recording_cleanup',{p_failed:claim.data.length-acknowledged});
    return respond({accepted:true,acknowledged});
  }
  return reject();
}

// Called only for pending queue jobs after signed agent admission. No URLs
// or prompt IDs accepted from the agent. Old agents must not acknowledge a
// managed preference that they cannot apply.
async function attachQueueReception(admin:AgentAdmin,org:string,jobs:Record<string,unknown>[],supported:boolean,periodicSupported=false,routingSupported=false){
 if(!jobs.length)return jobs;
 const {data,error}=await admin.from('pbx_queue_reception').select('queue_id,organization_id,enabled,voice,welcome_id,interval_seconds,periodic_enabled,periodic_sequence,timeout_action,timeout_target_id').eq('organization_id',org).in('queue_id',jobs.map(j=>String(j.id)));
 if(error)throw Error('Queue reception lookup failed');
 const result:Record<string,unknown>[]=[];
 for(const job of jobs){
  const row=(data||[]).find(r=>r.queue_id===job.id);
  if(!row){result.push(job);continue;}
  if(!supported||row.enabled&&(row.periodic_enabled===false||JSON.stringify(row.periodic_sequence)!=='["periodic"]')&&!periodicSupported||row.enabled&&['queue','extension'].includes(row.timeout_action)&&!routingSupported)continue;
  try{
  if(!['feminino','masculino'].includes(row.voice))throw Error('Invalid reception voice');
  const reception:Record<string,unknown>={enabled:row.enabled,voice:row.voice,interval:row.interval_seconds,welcome:null};
  if(periodicSupported){reception.periodic_enabled=row.periodic_enabled;reception.periodic_sequence=row.periodic_sequence;}
  if(routingSupported){reception.timeout_action=row.enabled?(row.timeout_action??'hangup'):'hangup';reception.timeout_target_id=row.enabled?row.timeout_target_id:null;}
  if(row.enabled&&row.welcome_id){
    const id=row.welcome_id;
    const {data:grant,error:ge}=await admin.from('pbx_reception_audio').select('prompt_id').eq('organization_id',org).eq('prompt_id',id).maybeSingle();
    if(ge||!grant)throw Error('Reception grant unavailable');
    const {data:p,error:pe}=await admin.from('pbx_audio_prompts').select('id,organization_id,storage_path,sha256,duration_seconds,size_bytes').eq('organization_id',org).eq('id',id).eq('status','uploaded').maybeSingle();
    if(pe||!p||!uuid.test(p.id)||p.storage_path!==org+'/'+p.id+'.wav')throw Error('Reception asset unavailable');
    const signed=await admin.storage.from('pbx-audio-prompts').createSignedUrl(p.storage_path,120);
    if(signed.error||!signed.data?.signedUrl)throw Error('Reception asset unavailable');
    reception.welcome={...p,url:signed.data.signedUrl};
  }
  result.push({...job,reception});
  }catch{console.error('PBX reception asset unavailable; queue remains pending');}
 }
 return result;
}

type FlowTarget = { kind: string; id: string };
type FlowCandidate = {
  id: string; organization_id: string; enabled: boolean;
  config: { version: number; fallback: FlowTarget; closed_target: FlowTarget;
    options: { target: FlowTarget }[]; welcome_id?: string; prompt_id?: string; closed_prompt_id?: string };
};

function isFlowCandidate(value: unknown, organizationId: string): value is FlowCandidate {
  if (!value || typeof value !== 'object') return false;
  const flow = value as Partial<FlowCandidate>;
  return typeof flow.id === 'string' && uuid.test(flow.id) &&
    flow.organization_id === organizationId && typeof flow.enabled === 'boolean' &&
    !!flow.config && Array.isArray(flow.config.options);
}

async function loadFlowJobs(admin:AgentAdmin,organizationId:string,nativeSupported=false,candidates?:FlowCandidate[]){
  let flows = candidates;
  if (!flows) {
    const {data,error}=await admin.from('pbx_call_flows')
      .select('id,organization_id,name,test_extension,enabled,updated_at,config')
      .eq('organization_id',organizationId).eq('provisioning_status','pending').order('updated_at').limit(2);
    if(error) throw Error('Flow lookup failed');
    flows = data || [];
  }
  const result=[];
  for(const flow of flows||[]){
    if(flow.config.version===2&&!nativeSupported)continue;
    if(!flow.enabled){result.push({flow,extensions:[],queues:[],prompts:[]});continue;}
    const targets=[flow.config.fallback,flow.config.closed_target,...flow.config.options.map(option=>option.target)];
    const extensionIds=[...new Set(targets.filter(target=>target.kind==='extension').map(target=>target.id))];
    const queueIds=[...new Set(targets.filter(target=>target.kind==='queue').map(target=>target.id))];
    if(flow.config.version===2&&flow.config.welcome_id){
      const {data:grant,error:grantError}=await admin.from('pbx_reception_audio').select('prompt_id').eq('organization_id',organizationId).eq('prompt_id',flow.config.welcome_id).maybeSingle();
      if(grantError||!grant)continue;
    }
    const promptIds=[...new Set([flow.config.prompt_id,flow.config.closed_prompt_id,flow.config.version===2?flow.config.welcome_id:null].filter(Boolean))];
    const [extensions,queues,prompts]=await Promise.all([
      extensionIds.length?admin.from('pbx_extensions').select('id,organization_id,number,endpoint_name,desired_enabled,provisioning_status')
        .eq('organization_id',organizationId).in('id',extensionIds):Promise.resolve({data:[],error:null}),
      queueIds.length?admin.from('pbx_queues').select('id,organization_id,test_extension,enabled,provisioning_status')
        .eq('organization_id',organizationId).in('id',queueIds):Promise.resolve({data:[],error:null}),
      promptIds.length?admin.from('pbx_audio_prompts').select('id,organization_id,storage_path,sha256,duration_seconds,size_bytes,status')
        .eq('organization_id',organizationId).in('id',promptIds):Promise.resolve({data:[],error:null}),
    ]);
    if(extensions.error||queues.error||prompts.error||extensions.data?.length!==extensionIds.length||
       queues.data?.length!==queueIds.length||prompts.data?.length!==promptIds.length)throw Error('Flow resources unavailable');
    const assets=[];
    for(const prompt of prompts.data||[]){
      if(prompt.status!=='uploaded'||prompt.storage_path!==`${organizationId}/${prompt.id}.wav`)throw Error('Invalid flow asset');
      const {data,error:signError}=await admin.storage.from('pbx-audio-prompts').createSignedUrl(prompt.storage_path,120);
      if(signError||!data?.signedUrl)throw Error('Private flow asset unavailable');
      assets.push({id:prompt.id,organization_id:organizationId,sha256:prompt.sha256,
        duration_seconds:Number(prompt.duration_seconds),size_bytes:prompt.size_bytes,url:data.signedUrl});
    }
    result.push({flow,extensions:(extensions.data||[]).map(item=>({id:item.id,organization_id:item.organization_id,
      number:item.number,endpoint:item.endpoint_name,enabled:item.desired_enabled})),queues:queues.data||[],prompts:assets});
  }
  return result;
}

Deno.serve(async request=>{
  if(request.method!=="POST") return respond({error:"Método não permitido"},405);
  if((request.headers.get("content-type")||"").split(";")[0]!=="application/json") return respond({error:"Content-Type inválido"},415);
  if(Number(request.headers.get("content-length")||"0")>16000) return respond({error:"Tamanho inválido"},413);
  const raw=await request.text();
  if(raw.length>16000) return respond({error:"Tamanho inválido"},413);
  const url=Deno.env.get("SUPABASE_URL");
  const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key) return respond({error:"Ponte não configurada"},503);
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const id=request.headers.get("X-Pbx-Agent")||"";
  const time=request.headers.get("X-Pbx-Time")||"";
  const seqRaw=request.headers.get("X-Pbx-Sequence")||"";
  const signature=request.headers.get("X-Pbx-Signature")||"";
  const seq=Number(seqRaw);
  if(!uuid.test(id)||!/^[0-9]{13}$/.test(time)||!/^[1-9][0-9]{0,13}$/.test(seqRaw)||
     !Number.isSafeInteger(seq)||Math.abs(Date.now()-Number(time))>120000||
     !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return respond({error:"Identificação inválida"},401);
  try {
    const {data:agent,error:lookupError}=await admin.from("pbx_agents")
      .select("id,organization_id,public_key,next_public_key,enabled,last_sequence").eq("id",id).maybeSingle();
    if(lookupError||!agent?.enabled||seq<=Number(agent.last_sequence)) return respond({error:"Agente não autorizado"},401);
    const signedText=time+"\n"+seqRaw+"\n"+raw;
    const verifyWith=async(encoded:string)=>{
      try{
        const imported=await crypto.subtle.importKey("raw",decode(encoded) as BufferSource,{name:"Ed25519"},false,["verify"]);
        return await crypto.subtle.verify("Ed25519",imported,decode(signature) as BufferSource,new TextEncoder().encode(signedText));
      }catch{return false;}
    };
    // Rotação escalonada: a chave nova (pendente) vale até a primeira assinatura válida e então é promovida.
    let verified=await verifyWith(agent.public_key);
    let usedNextKey=false;
    if(!verified&&agent.next_public_key){verified=await verifyWith(agent.next_public_key);usedNextKey=verified;}
    if(!verified) return respond({error:"Assinatura inválida"},401);
    let body:Record<string,unknown>;
    try {
      body=JSON.parse(raw);
      if(!body||typeof body!=="object"||Array.isArray(body)) throw Error();
    } catch {return respond({error:"JSON inválido"},400)}
    const advanceFields:Record<string,unknown>={last_sequence:seq,last_seen_at:new Date().toISOString()};
    if(usedNextKey){advanceFields.public_key=agent.next_public_key;advanceFields.next_public_key=null;}
    const {data:advanced,error:advanceError}=await admin.from("pbx_agents")
      .update(advanceFields)
      .eq("id",agent.id).eq("enabled",true).lt("last_sequence",seq).select("id").maybeSingle();
    if(advanceError||!advanced) return respond({error:"Requisição repetida ou agente revogado"},409);
    // Admission is service-only and runs AFTER Ed25519 verification and the
    // atomic replay barrier. Generic reports never refresh capability freshness.
    const {data:admission,error:admissionError}=await admin.rpc("pbx_admit_agent_request",{
      p_agent_id:agent.id,p_sequence:seq,p_action:typeof body.action==="string"?body.action:"",
      p_protocol_version:typeof body.protocol_version==="number"&&Number.isInteger(body.protocol_version)?body.protocol_version:null,
      p_profile_id:typeof body.profile_id==="string"?body.profile_id:null,
      p_profile_context:typeof body.profile_context==="string"?body.profile_context:null,
    });
    if(admissionError) return respond({error:"Não foi possível validar a capacidade do agente"},503);
    if(admission?.allowed!==true) return respond({error:"Agente sem capacidade de operação para esta empresa"},403);
    const isPlatform=admission.is_platform===true;
    if(body.action==="poll"){
      const routingReady=Array.isArray(body.features)&&body.features.length<=32&&body.features.includes("queue-reception-v1")&&body.features.includes("queue-routing-v1");
      const periodicReady=routingReady||Array.isArray(body.features)&&body.features.length<=32&&body.features.includes("queue-reception-v1")&&body.features.includes("queue-periodic-v1");
      // queue-routing-v1 was introduced after zero-wait support and is advertised
      // by the current provisioner only after runtime admission. Older agents
      // without this proof must not be silently enabled.
      const unlimitedReady=(body.protocol_version===2||body.protocol_version===3)&&routingReady;
      const periodicCap=await admin.from("pbx_agents").update({unlimited_queue_wait_ready:unlimitedReady,queue_periodic_ready_at:periodicReady?new Date().toISOString():null,queue_timeout_ready_at:routingReady?new Date().toISOString():null}).eq("id",agent.id).eq("enabled",true).eq("last_sequence",seq);
      if(periodicCap.error)console.error("PBX periodic capability unavailable");
      // Catálogo de áudios: só agentes atualizados declaram a capacidade e sincronizam prévias.
      const catalogReady=Array.isArray(body.features)&&body.features.length<=32&&body.features.includes("audio-catalog-v1");
      let previewPublish:string[]|undefined;
      if(catalogReady){
        const ready=await admin.from("pbx_agents").update({audio_catalog_ready_at:new Date().toISOString()}).eq("id",agent.id).eq("enabled",true).eq("last_sequence",seq);
        if(ready.error)console.error("PBX audio catalog capability unavailable");
        if(body.audio_sync!==undefined){
          try{previewPublish=await syncPreviews(admin,agent.organization_id,isPlatform,body.audio_sync);}
          catch{console.error("PBX preview sync unavailable");}
        }
      }
      // Telemetria enviada no mesmo ciclo assinado, sem conexao adicional
      // e sem bloquear ramais ou a entrega de credenciais em caso de falha.
      // Optional signed observations; old agents continue operating unchanged.
      if (Array.isArray(body.extension_presence) && body.extension_presence.length > 0 && body.extension_presence.length <= 120) {
        try {
          const result = await admin.rpc("pbx_record_extension_presence_v1", {
            p_agent_id: agent.id, p_sequence: seq, p_presence: body.extension_presence
          });
          if (result.error) console.error("PBX extension presence unavailable", result.error.code);
        } catch { console.error("PBX extension presence unavailable"); }
      }
      const telemetry = Array.isArray(body.telemetry) ? body.telemetry : [];
      if(telemetry.length <= 10 && telemetry.length > 0) {
        const states = new Set(["available","busy","ringing","paused","unavailable","unknown"]);
        const valid = telemetry.every((entry:unknown) => {
          if(!entry || typeof entry!=="object" || Array.isArray(entry)) return false;
          const item=entry as Record<string,unknown>;
          if(typeof item.queue_id!=="string" || !uuid.test(item.queue_id) ||
            !["active","missing"].includes(String(item.queue_state)) ||
            typeof item.waiting_count!=="number" || !Number.isInteger(item.waiting_count) ||
            Number(item.waiting_count)<0 || Number(item.waiting_count)>500 ||
            !Array.isArray(item.members) || item.members.length>20) return false;
          const nums=new Set<number>();
          return item.members.every((member:unknown)=>{
            if(!member || typeof member!=="object" || Array.isArray(member)) return false;
            const m=member as Record<string,unknown>;
            const num=Number(m.number);
            if(typeof m.number!=="number" || !Number.isInteger(num) ||
              num<100 || num>9999 || !states.has(String(m.state)) || nums.has(num)) return false;
            nums.add(num);
            return true;
          });
        });
        if(valid){
          const ids=telemetry.map((entry:{queue_id:string})=>entry.queue_id);
          if(new Set(ids).size!==ids.length) return respond({error:"Identificadores de fila duplicados"},400);
          // A RPC filtra a empresa, deduplica estado idêntico e mantém
          // sampled_at vivo a cada 60s, evitando WAL e Realtime redundantes.
          const published=await admin.rpc("pbx_write_queue_telemetry_v1",{
            p_agent_id:agent.id,p_telemetry:telemetry
          });
          if(published.error){
            // Retrocompatibilidade: se a migration ainda não foi aplicada,
            // a telemetria anterior continua funcionando.
            console.error("PBX queue telemetry optimized write unavailable",published.error.code);
            const allowed=await admin.from("pbx_queues").select("id")
              .eq("organization_id",agent.organization_id)
              .eq("enabled",true).eq("provisioning_status","applied").in("id",ids);
            if(!allowed.error&&allowed.data?.length){
              const allowedIds=new Set(allowed.data.map(q=>q.id));
              const sampledAt=new Date().toISOString();
              const rows=telemetry.filter((entry:{queue_id:string})=>allowedIds.has(entry.queue_id))
                .map((entry:{queue_id:string;queue_state:string;waiting_count:number;members:unknown[]})=>({
                  queue_id:entry.queue_id,organization_id:agent.organization_id,
                  waiting_count:entry.waiting_count,queue_state:entry.queue_state,
                  members:entry.members,sampled_at:sampledAt,
                }));
              if(rows.length)await admin.from("pbx_queue_live_status").upsert(rows,{onConflict:"queue_id"});
            }
          }
        } else {
          console.error("PBX telemetry malformed");
        }
      }
      // Credenciais expiradas são removidas pelo Cron privado a cada 2 minutos.
      // O agente continua buscando entregas pendentes a cada poll; a conexão
      // do ramal nunca depende do intervalo do job de limpeza.
      let data:unknown[]=[];
      let loginRequests:unknown[]=[];
      let queueJobs:Record<string,unknown>[]=[];
      let availabilityJobs:unknown[]=[];
      const historyEndpoints=new Set<string>();
      const features = Array.isArray(body.features) && body.features.length <= 32 ? body.features : [];
      const supportsFlows = features.includes('flows-v1');
      const bootstrapArgs={
        p_agent_id:agent.id,p_protocol_version:body.protocol_version===2||body.protocol_version===3?body.protocol_version:1
      };
      let boot = await admin.rpc(supportsFlows ? "pbx_poll_bootstrap_v2" : "pbx_poll_bootstrap_v1",bootstrapArgs);
      if (supportsFlows && boot.error) boot = await admin.rpc("pbx_poll_bootstrap_v1", bootstrapArgs);
      let flowCandidates:FlowCandidate[]|undefined;
      const snapshot=boot.data as Record<string,unknown>|null;
      if(!boot.error&&snapshot&&
         Array.isArray(snapshot.jobs)&&snapshot.jobs.length<=10&&
         Array.isArray(snapshot.login_requests)&&snapshot.login_requests.length<=10&&
         Array.isArray(snapshot.queue_jobs)&&snapshot.queue_jobs.length<=10&&
         Array.isArray(snapshot.availability_jobs)&&snapshot.availability_jobs.length<=10&&
         Array.isArray(snapshot.history_endpoints)&&snapshot.history_endpoints.length<=1200&&
         snapshot.history_endpoints.every(x=>typeof x==="string"&&x.length<=80)){
        data=snapshot.jobs;
        loginRequests=snapshot.login_requests;
        queueJobs=snapshot.queue_jobs as Record<string,unknown>[];
        availabilityJobs=snapshot.availability_jobs;
        for(const endpoint of snapshot.history_endpoints as string[])historyEndpoints.add(endpoint);
        if (Array.isArray(snapshot.flow_candidates)&&snapshot.flow_candidates.length<=2&&
            snapshot.flow_candidates.every(row=>isFlowCandidate(row,agent.organization_id))) {
          flowCandidates=snapshot.flow_candidates;
        }
      }else{
        // Compatibilidade entre deploys: preservar as consultas individuais
        // em caso de migration ausente/erro, sem bloquear login ou filas.
        if(boot.error)console.error("PBX consolidated bootstrap unavailable",boot.error.code);
        const extensions=await admin.from("pbx_extensions")
          .select("id,organization_id,number,endpoint_name,desired_enabled,updated_at")
          .eq("organization_id",agent.organization_id).eq("is_managed",true)
          .eq("provisioning_status","pending").order("updated_at").limit(10);
        if(extensions.error)return respond({error:"Erro ao consultar ramais"},503);
        data=extensions.data||[];
        const logins=await admin.from("pbx_browser_login_requests")
          .select("id,organization_id,extension_id,public_key_base64,expires_at")
          .eq("organization_id",agent.organization_id).eq("agent_id",agent.id)
          .eq("status","pending").gt("expires_at",new Date().toISOString())
          .order("created_at").limit(10);
        if(logins.error)return respond({error:"Erro ao consultar solicitações de acesso"},503);
        loginRequests=logins.data||[];
        const queues=await admin.from("pbx_queues")
          .select("id,organization_id,name,test_extension,strategy,ring_seconds,max_wait_seconds,enabled,updated_at")
          .eq("organization_id",agent.organization_id)
          .eq("provisioning_status","pending").order("updated_at").limit(10);
        if(queues.error)return respond({error:"Não foi possível consultar filas"},503);
        if(queues.data?.length){
          const members=await admin.from("pbx_queue_members")
            .select("queue_id,position,pbx_extensions(organization_id,number,endpoint_name,desired_enabled,provisioning_status)")
            .in("queue_id",queues.data.map(queue=>queue.id)).order("position");
          if(members.error)return respond({error:"Não foi possível consultar membros da fila"},503);
          queueJobs=queues.data.map(queue=>({
            ...queue,
            members:(members.data||[]).filter(member=>member.queue_id===queue.id).map(member=>({
              position:member.position,
              organization_id:(member.pbx_extensions as unknown as {organization_id:string}|null)?.organization_id,
              number:(member.pbx_extensions as unknown as {number:number}|null)?.number,
              endpoint_name:(member.pbx_extensions as unknown as {endpoint_name:string}|null)?.endpoint_name,
              desired_enabled:(member.pbx_extensions as unknown as {desired_enabled:boolean}|null)?.desired_enabled,
              provisioning_status:(member.pbx_extensions as unknown as {provisioning_status:string}|null)?.provisioning_status,
            })),
          }));
        }
        const historySignal=AbortSignal.timeout(2000);
        const [extensionsHistory,trunksHistory]=await Promise.all([
          admin.from("pbx_extensions").select("endpoint_name")
            .eq("organization_id",agent.organization_id).limit(1001).abortSignal(historySignal),
          isPlatform?admin.from("pbx_trunks").select("inbound_endpoint,outbound_endpoint")
            .eq("organization_id",agent.organization_id).eq("agent_id",agent.id).limit(101).abortSignal(historySignal)
            :Promise.resolve({data:[],error:null}),
        ]);
        if(!extensionsHistory.error&&!trunksHistory.error&&
           (extensionsHistory.data?.length||0)<=1000&&(trunksHistory.data?.length||0)<=100){
          for(const ext of extensionsHistory.data||[])historyEndpoints.add(ext.endpoint_name);
          for(const trunk of trunksHistory.data||[]){
            historyEndpoints.add(trunk.inbound_endpoint);historyEndpoints.add(trunk.outbound_endpoint);
          }
        }
        if(body.protocol_version===2||body.protocol_version===3){
          const available=await admin.rpc("pbx_poll_queue_availability",{p_agent_id:agent.id});
          if(!available.error&&Array.isArray(available.data)&&available.data.length<=10)availabilityJobs=available.data;
        }
      }
      // Do not acknowledge a potentially managed queue if its configuration could not be read.
      try{queueJobs=await attachQueueReception(admin,agent.organization_id,queueJobs,Array.isArray(body.features)&&body.features.length<=32&&body.features.includes("queue-reception-v1"),periodicReady,routingReady);}
      catch{queueJobs=[];console.error("PBX queue reception unavailable");}
      let flowJobs:unknown[]=[];
      if(supportsFlows){
        // A legacy agent never receives commands for uninstalled media support.
        // Failure here must not block phone login, queue control or call history.
        try{flowJobs=await loadFlowJobs(admin,agent.organization_id,features.includes('queue-reception-v1'),flowCandidates);}
        catch{console.error('PBX flow resources unavailable');}
      }
      let sipTrunks:unknown[]|undefined;
      if(!isPlatform&&body.protocol_version===3&&Array.isArray(body.features)&&body.features.length<=32&&body.features.includes('sip_trunks_v1')){
        // Optional support must never prevent existing phone logins. No secret
        // is selected before the verified profile's fresh capability admission.
        try{
          const admitted=await admin.rpc('pbx_admit_sip_trunk_poll',{p_agent_id:agent.id,p_sequence:seq,p_features:body.features});
          if(!admitted.error&&admitted.data===true){
            const result=await admin.rpc('pbx_poll_sip_trunks',{p_agent_id:agent.id});
            if(!result.error&&Array.isArray(result.data)&&result.data.length<=100)sipTrunks=result.data;
            const history=await admin.rpc('pbx_sip_history_endpoints',{p_agent_id:agent.id});
            const prefix=`uwt-${agent.organization_id.replaceAll('-','')}-`;
            if(!history.error&&Array.isArray(history.data)&&history.data.length<=100&&
              history.data.every((endpoint:unknown)=>typeof endpoint==='string'&&endpoint.startsWith(prefix)&&/^uwt-[a-f0-9]{32}-[a-f0-9]{32}-ep$/.test(endpoint))){
              for(const endpoint of history.data)historyEndpoints.add(endpoint);
            }
          }
        }catch{console.error('PBX SIP configuration unavailable');}
      }
      let legacyTrunks:unknown[]|undefined;
      if(isPlatform&&body.protocol_version===2&&Array.isArray(body.features)&&body.features.length<=32&&body.features.every(feature=>typeof feature==='string')&&body.features.includes('legacy_trunks_v1')){
        try{
          const reports=body.legacy_trunk_reports===undefined?[]:body.legacy_trunk_reports;
          if(!Array.isArray(reports)||reports.length>1)throw Error('Invalid report');
          const safeReports=reports.map(report=>{
            if(!report||!uuid.test(String(report.id))||!Number.isSafeInteger(report.revision)||report.revision<1||
              !['applied','failed'].includes(report.status)||typeof report.enabled!=='boolean'||
              !['registered','unregistered','unknown'].includes(report.registration_state)||
              typeof report.host!=='string'||report.host.length>253||typeof report.username!=='string'||report.username.length>128||
              !Number.isInteger(report.port)||report.port<1||report.port>65535)throw Error('Invalid report');
            return {id:report.id,revision:report.revision,status:report.status,enabled:report.enabled,
              registration_state:report.registration_state,host:report.host,username:report.username,port:report.port};
          });
          const admitted=await admin.rpc('pbx_admit_legacy_trunk_poll',{p_agent_id:agent.id,p_sequence:seq,p_features:body.features});
          if(!admitted.error&&admitted.data===true){
            const synced=await admin.rpc('pbx_sync_legacy_trunks',{p_agent_id:agent.id,p_sequence:seq,p_reports:safeReports});
            if(!synced.error&&Array.isArray(synced.data)&&synced.data.length<=1&&synced.data.every(job=>
              job.organization_id===agent.organization_id&&uuid.test(String(job.id))&&Number.isSafeInteger(job.revision)&&job.revision>0&&typeof job.enabled==='boolean'))legacyTrunks=synced.data;
          }
        }catch{console.error('PBX existing trunk controls unavailable');}
      }
      let universalTelephony:unknown=undefined;
      if(((isPlatform&&body.protocol_version===2)||(!isPlatform&&body.protocol_version===3))&&Array.isArray(body.features)&&body.features.length<=32&&body.features.every(feature=>typeof feature==='string')&&body.features.includes('universal_telephony_v1')){
        try{
          const admitted=await admin.rpc('pbx_admit_universal_telephony_poll',{p_agent_id:agent.id,p_sequence:seq,p_features:body.features});
          if(!admitted.error&&admitted.data===true){
            const report=body.universal_report;
            let expiredReportProof=false;
            const hashValid=(hash:unknown)=>typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash);
            const integer=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=1000000;
            if(report!==undefined){
              if(!isRecord(report)||!isRevision(report.revision)||(report.status!=='applied'&&report.status!=='failed')||!(hashValid(report.hash)||(report.status==='failed'&&report.hash===null)))throw Error('Invalid universal report');
              const obs=report.observed;
              if(!isRecord(obs)||typeof obs.ready!=='boolean'||typeof obs.legacy_coverage!=='boolean'||!integer(obs.active_legs)||!Array.isArray(obs.connections)||obs.connections.length>100)throw Error('Invalid observation');
              const seen=new Set<string>();
              const connections=obs.connections.map((row:unknown)=>{
                if(!isRecord(row)||typeof row.connection_id!=='string'||!uuid.test(row.connection_id)||seen.has(row.connection_id)||typeof row.state!=='string'||!['registered','registering','unregistered','authentication_failed','network_failed','disabled','divergent','unknown','available'].includes(row.state)||!integer(row.used)||!integer(row.inbound_used)||!integer(row.outbound_used)||row.used!==row.inbound_used+row.outbound_used||!(row.available===null||integer(row.available))||typeof row.checked_at!=='string'||!Number.isFinite(Date.parse(row.checked_at)))throw Error('Invalid observation');
                seen.add(row.connection_id);
                return {connection_id:row.connection_id,state:row.state,used:row.used,inbound_used:row.inbound_used,outbound_used:row.outbound_used,available:row.available,checked_at:row.checked_at};
              });
              const acknowledged=await admin.rpc('pbx_report_universal_telephony',{p_agent_id:agent.id,p_revision:report.revision,p_status:report.status,p_observed:{ready:obs.ready,active_legs:obs.active_legs,legacy_coverage:obs.legacy_coverage,connections},p_hash:report.hash});
              if(acknowledged.error){
                // Discard the rejected report; only a new admitted full snapshot may recover.
                expiredReportProof=acknowledged.error.code==='42501'&&acknowledged.error.message==='Snapshot lease unavailable';
                if(!expiredReportProof)throw Error('Report unavailable');
              }
            }
            const revision=!expiredReportProof&&isRevision(body.universal_revision)?body.universal_revision:null;
            const hash=!expiredReportProof&&hashValid(body.universal_hash)?body.universal_hash:null;
            const result=await admin.rpc('pbx_poll_universal_telephony',{p_agent_id:agent.id,p_applied_revision:revision,p_applied_hash:hash});
            const snapshot=result.data,now=Date.now()/1000;
            if(result.error)throw Error('Universal poll refused '+String(result.error.code||'').slice(0,12));
            // O banco devolve null quando não há configuração para a empresa: nada a entregar, sem erro.
            if(snapshot===null&&!result.error){/* nada a entregar neste ciclo */}
            else{
            if(result.error||!snapshot||snapshot.schema_version!==1||snapshot.organization_id!==agent.organization_id||snapshot.agent_id!==agent.id||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<1||typeof snapshot.issued_at!=='number'||typeof snapshot.expires_at!=='number'||!Number.isFinite(snapshot.issued_at)||!Number.isFinite(snapshot.expires_at)||snapshot.issued_at<now-100||snapshot.issued_at>now+5||snapshot.expires_at<=now||snapshot.expires_at>now+100||snapshot.expires_at<=snapshot.issued_at||snapshot.expires_at-snapshot.issued_at>100)throw Error('Invalid universal envelope');
            const envelope={schema_version:1,organization_id:agent.organization_id,agent_id:agent.id,revision:snapshot.revision,issued_at:snapshot.issued_at,expires_at:snapshot.expires_at,hash:snapshot.hash};
            if(snapshot.unchanged===true){
              if(!hashValid(snapshot.hash)||snapshot.revision!==revision||snapshot.hash!==hash)throw Error('Invalid incremental delivery');
              universalTelephony={...envelope,unchanged:true};
            }else{
              if(snapshot.hash!==null&&!hashValid(snapshot.hash)||!snapshot.document||typeof snapshot.document!=='object'||Array.isArray(snapshot.document)||JSON.stringify(snapshot.document).length>1500000||!Array.isArray(snapshot.extensions)||snapshot.extensions.length>1000||!Array.isArray(snapshot.credentials)||snapshot.credentials.length>100)throw Error('Invalid universal catalog');
              const extensions=snapshot.extensions.map((row:unknown)=>{
                if(!isRecord(row)||!uuid.test(String(row.id))||!Number.isInteger(row.number)||typeof row.endpoint_name!=='string'||!(/^uw-[a-f0-9]{32}$/.test(row.endpoint_name)||(isPlatform&&row.endpoint_name==='union-301'&&row.number===301))||typeof row.enabled!=='boolean'||!isCallMode(row.external_mode))throw Error('Invalid extension');
                return {id:row.id,number:row.number,endpoint_name:row.endpoint_name,enabled:row.enabled,external_mode:row.external_mode};
              });
              const credentials=snapshot.credentials.map((row:unknown)=>{
                if(!isRecord(row)||!uuid.test(String(row.connection_id))||typeof row.password!=='string'||row.password.length<1||row.password.length>256||/[\r\n\0]/.test(row.password))throw Error('Invalid credentials');
                return {connection_id:row.connection_id,password:row.password};
              });
              universalTelephony={...envelope,document:snapshot.document,extensions,credentials};
            }
            }
          }
        }catch(failure){
          // As mensagens lancadas aqui sao fixas; nunca incluem o catalogo nem credenciais.
          console.error('PBX universal configuration unavailable',agent.organization_id,failure instanceof Error?failure.message.slice(0,80):'unknown');
        }
      }
      let callModes:unknown=undefined;
      if(((isPlatform&&body.protocol_version===2)||(!isPlatform&&body.protocol_version===3))&&Array.isArray(body.features)&&body.features.length<=32&&body.features.every(feature=>typeof feature==='string')&&body.features.includes('call_modes_v2')){
        try{
          const admitted=await admin.rpc('pbx_admit_call_modes_poll_v2',{p_agent_id:agent.id,p_sequence:seq,p_features:body.features});
          if(!admitted.error&&admitted.data===true){
            const report=body.call_modes_report;
            if(report!==undefined){
              if(!isRecord(report)||!isRevision(report.revision)||(report.status!=='applied'&&report.status!=='failed'))throw Error('Invalid report');
              const acknowledged=await admin.rpc('pbx_report_call_modes_v2',{p_agent_id:agent.id,p_revision:report.revision,p_status:report.status});
              if(acknowledged.error)throw Error('Report unavailable');
            }
            const result=await admin.rpc('pbx_poll_call_modes_v2',{p_agent_id:agent.id});
            const snapshot=result.data;
            if(result.error||!snapshot||snapshot.organization_id!==agent.organization_id||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<1||!Array.isArray(snapshot.extensions)||snapshot.extensions.length>1000)throw Error('Invalid catalog');
            const extensions=snapshot.extensions.map((row:unknown)=>{
              if(!isRecord(row)||!uuid.test(String(row.id))||typeof row.endpoint_name!=='string'||row.endpoint_name.length>80||!Number.isInteger(row.number)||!['mode','internal_mode','external_mode'].every(key=>isCallMode(row[key]))||typeof row.enabled!=='boolean'||typeof row.is_managed!=='boolean')throw Error('Invalid extension');
              return {id:row.id,endpoint_name:row.endpoint_name,number:row.number,mode:row.mode,internal_mode:row.internal_mode,external_mode:row.external_mode,enabled:row.enabled,is_managed:row.is_managed};
            });
            callModes={organization_id:agent.organization_id,revision:snapshot.revision,extensions};
          }
        }catch{console.error('PBX extension call modes unavailable');}
      }
      let recordingPolicy:unknown=undefined;
      if((body.protocol_version===2||body.protocol_version===3)&&Array.isArray(body.features)&&body.features.length<=32&&body.features.every(feature=>typeof feature==='string')&&body.features.includes('recordings_v1')){
        try{
          const admitted=await admin.rpc('pbx_admit_recording_poll',{p_agent_id:agent.id,p_sequence:seq,p_features:body.features});
          if(!admitted.error&&admitted.data===true){
            const report=body.recording_report as Record<string,unknown>|undefined;
            if(report&&uuid.test(String(report.revision))&&['applied','failed'].includes(String(report.status)))await admin.rpc('pbx_report_recording_policy',{p_agent_id:agent.id,p_revision:report.revision,p_status:report.status,p_error:report.status==='failed'?'Recording policy application failed':null});
            const policy=await admin.rpc('pbx_poll_recording_policy',{p_agent_id:agent.id});
            if(!policy.error){
              recordingPolicy=policy.data;
              const p=policy.data;
              if(p?.organization_id!==undefined&&p.organization_id!==agent.organization_id)throw Error('Invalid policy');
              if(p?.notice_enabled&&p.notice_prompt){
                const prompt=p.notice_prompt;
                if(!uuid.test(prompt.id)||prompt.storage_path!==`${agent.organization_id}/${prompt.id}.wav`)throw Error('Invalid notice');
                const signed=await admin.storage.from('pbx-audio-prompts').createSignedUrl(prompt.storage_path,120);
                if(signed.error||!signed.data?.signedUrl)throw Error('Notice unavailable');
                recordingPolicy={...p,notice_prompt:{...prompt,url:signed.data.signedUrl}};
              }
            }
          }
        }catch{recordingPolicy=undefined;console.error('PBX recording configuration unavailable');}
      }
      try{
        queueJobs=await attachCatalogAudio(admin,agent.organization_id,"queue",queueJobs,job=>String(job.id),catalogReady);
        flowJobs=await attachCatalogAudio(admin,agent.organization_id,"flow",flowJobs as {flow:{id:string}}[],job=>job.flow.id,catalogReady);
      }catch{queueJobs=[];flowJobs=[];console.error("PBX catalog audio unavailable");}
      // Conferido depois de ler as filas: uma publicação feita no meio do ciclo aparece aqui como pendente
      // ou a versão da fila já lida fica antiga e a confirmação é recusada.
      let audioDefaults:Awaited<ReturnType<typeof syncDefaults>>|undefined;
      if(catalogReady&&Array.isArray(body.features)&&body.features.includes("audio-defaults-v1")){
        try{audioDefaults=await syncDefaults(admin,agent.organization_id,isPlatform,body.audio_defaults);}
        catch{audioDefaults={send:{},publish:[],stale:true};console.error("PBX audio defaults unavailable");}
      }
      // Aviso padrão ainda não baixado: só o que vai tocá-lo espera; desativações seguem normalmente.
      if(audioDefaults?.stale)queueJobs=queueJobs.filter(job=>
        job.enabled===false||(job.reception as {enabled?:boolean}|undefined)?.enabled!==true);
      return respond({jobs:data||[],login_requests:loginRequests||[],queue_jobs:queueJobs,
        ...(audioDefaults&&Object.keys(audioDefaults.send).length?{audio_defaults:audioDefaults.send}:{}),
        ...(audioDefaults?.publish.length?{audio_defaults_publish:audioDefaults.publish}:{}),
        ...(previewPublish===undefined?{}:{preview_publish:previewPublish}),
        history_endpoints: [...historyEndpoints],availability_jobs:availabilityJobs,flow_jobs:flowJobs,
        ...(sipTrunks===undefined?{}:{sip_trunks:sipTrunks}),...(legacyTrunks===undefined?{}:{legacy_trunks:legacyTrunks}),...(callModes===undefined?{}:{call_modes:callModes}),...(universalTelephony===undefined?{}:{universal_telephony:universalTelephony}),...(recordingPolicy===undefined?{}:{recording_policy:recordingPolicy})});
    }
    if(body.action==='report_sip_trunks'){
      if(!Array.isArray(body.results)||body.results.length<1||body.results.length>200)return respond({error:'Confirmação de troncos inválida'},400);
      const {data,error}=await admin.rpc('pbx_report_sip_trunks',{p_agent_id:agent.id,p_results:body.results});
      if(error||typeof data?.acknowledged!=='number')return respond({error:'Troncos sem confirmação'},503);
      return respond({accepted:true,acknowledged:data.acknowledged});
    }
    if(body.action==="report_availability"){
      if(!Array.isArray(body.results)||body.results.length<1||body.results.length>10)
        return respond({error:"Lote de disponibilidade inválido"},400);
      const {data,error}=await admin.rpc("pbx_report_queue_availability",{
        p_agent_id:agent.id,p_results:body.results,
      });
      if(error || data?.accepted!==true) return respond({error:"Disponibilidade não confirmada"},503);
      return respond({accepted:true,acknowledged:data.acknowledged});
    }
    if(body.action==="report_extension_presence"){
      const items=body.extension_presence;
      if(!Array.isArray(items)||items.length<1||items.length>120||
         !items.every(item=>isRecord(item)&&typeof item.observed_at==="string"&&
           /^\d{4}-\d\d-\d\dT/.test(item.observed_at))) return respond({error:"Presença inválida"},400);
      const result=await admin.rpc("pbx_record_extension_presence_v1",{
        p_agent_id:agent.id,p_sequence:seq,p_presence:items
      });
      if(result.error)return respond({error:"Presença não confirmada"},503);
      return respond({accepted:true,acknowledged:result.data});
    }
    if(body.action==="report_calls"){
      if(body.records===undefined&&body.recording_transfer&&typeof body.recording_transfer==='object'&&!Array.isArray(body.recording_transfer)){
        return await recordingTransfer(admin,agent,body.recording_transfer as Record<string,unknown>,url,key,isPlatform);
      }
      if(!Array.isArray(body.records)||body.records.length<1||body.records.length>10)
        return respond({error:"Lote de chamadas inválido"},400);
      const {data,error}=await admin.rpc("pbx_ingest_call_records",{
        p_agent_id:agent.id,p_records:body.records,
      });
      if(error){
        // Do not log callers, destinations or raw database error messages.
        console.error("PBX call metadata rejected",error.code);
        return respond({error:"Histórico não confirmado"},["23514","22007","22008","22P02"].includes(error.code)?400:503);
      }
      if(data?.accepted!==true) return respond({error:"Histórico não confirmado"},503);
      if(body.recording_transfer&&typeof body.recording_transfer==='object'&&!Array.isArray(body.recording_transfer)){
        return await recordingTransfer(admin,agent,body.recording_transfer as Record<string,unknown>,url,key,isPlatform);
      }
      return respond({accepted:true,acknowledged:data.acknowledged});
    }
    if(body.action==='report_flow'){
      const flowId=String(body.id||''),version=String(body.version||''),status=String(body.status||'');
      if(!uuid.test(flowId)||!/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(version)||
         !['applied','failed'].includes(status))return respond({error:'Confirmação de fluxo inválida'},400);
      const {data,error}=await admin.from('pbx_call_flows').update({provisioning_status:status,
        last_error:status==='failed'?'A central não conseguiu aplicar este fluxo. Confira avisos e destinos.':null})
        .eq('id',flowId).eq('organization_id',agent.organization_id).eq('provisioning_status','pending')
        .eq('updated_at',version).select('id').maybeSingle();
      if(error)return respond({error:'Fluxo sem confirmação'},503);
      return respond({accepted:Boolean(data),stale:!data});
    }
    if(body.action==="report_queue"){
      const queueId=String(body.id||""),version=String(body.version||""),status=String(body.status||"");
      if(!uuid.test(queueId)||
        !/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(version)||
        !["applied","failed"].includes(status)) return respond({error:"Confirmação de fila inválida"},400);
      const errorText=status==="failed"?String(body.error||"Falha ao configurar fila").slice(0,240):null;
      const {data,error}=await admin.from("pbx_queues")
        .update({provisioning_status:status,last_error:errorText})
        .eq("id",queueId).eq("organization_id",agent.organization_id)
        .eq("provisioning_status","pending").eq("updated_at",version).select("id").maybeSingle();
      if(error) return respond({error:"Falha ao confirmar configuração de fila"},503);
      return respond({accepted:Boolean(data),stale:!data});
    }
    if(body.action==="report_login"){
      const requestId=String(body.id||""),ciphertext=String(body.ciphertext||"");
      if(!uuid.test(requestId)||!/^[A-Za-z0-9+/]{342}==$/.test(ciphertext)) {
        return respond({error:"Resposta criptografada inválida"},400);
      }
      const {data,error}=await admin.from("pbx_browser_login_requests")
        .update({status:"ready",encrypted_secret:ciphertext,fulfilled_at:new Date().toISOString()})
        .eq("id",requestId).eq("organization_id",agent.organization_id)
        .eq("agent_id",agent.id)
        .eq("status","pending").gt("expires_at",new Date().toISOString())
        .select("id").maybeSingle();
      if(error) return respond({error:"Não foi possível entregar a credencial criptografada"},503);
      return respond({accepted:Boolean(data)});
    }
    if(body.action==="report"){
      const jobId=String(body.id||""),version=String(body.version||""),status=String(body.status||"");
      if(!uuid.test(jobId)||!/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(version)||
        !["applied","failed"].includes(status)) return respond({error:"Confirmação inválida"},400);
      const errorText=status==="failed"?String(body.error||"Falha na VPS").slice(0,240):null;
      const {data,error}=await admin.from("pbx_extensions")
        .update({provisioning_status:status,last_error:errorText})
        .eq("id",jobId).eq("organization_id",agent.organization_id)
        .eq("is_managed",true).eq("provisioning_status","pending")
        .eq("updated_at",version).select("id").maybeSingle();
      if(error) return respond({error:"Erro ao confirmar operação"},503);
      return respond({accepted:Boolean(data),stale:!data});
    }
    return respond({error:"Ação desconhecida"},400);
  } catch(error){
    console.error("PBX bridge error",error instanceof Error?error.name:"unknown");
    return respond({error:"Falha temporária da ponte"},503);
  }
});
