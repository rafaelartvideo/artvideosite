import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';
test('only the recordings policy display uses foreground polling', () => {
 const source = readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx', 'utf8');
 assert.match(source, /policy\?\.status !== 'pending'[^;]*;\s*return startForegroundPolling\(15_000,/);
 assert.match(source, /createRecordingsApi\(supabase, organizationId, signal\)\.policy\(\)/);
});
async function load() {
 const request = await transformWithEsbuild(readFileSync('src/features/telephony/application/pbx-request.ts','utf8'),'pbx-request.ts',{loader:'ts'});
 const source = readFileSync('src/features/telephony/application/recordings.ts','utf8').replace("'./pbx-request'",JSON.stringify('data:text/javascript;base64,'+Buffer.from(request.code).toString('base64')));
 const built = await transformWithEsbuild(source,'recordings.ts',{loader:'ts'});
 return import('data:text/javascript;base64,'+Buffer.from(built.code).toString('base64'));
}
test('recording defaults are off and bounded; disabled drafts work offline',async()=>{
 const api=await load();const d=api.newRecordingPolicy();assert.equal(d.enabled,false);assert.equal(d.notice_enabled,true);
 assert.doesNotThrow(()=>api.validateRecordingPolicy(d,false,false,[]));
 for(const [field,values] of Object.entries({retention_days:[0,91,1.2],quota_bytes:[67108863,10737418241],max_duration_seconds:[299,7201]})) for(const value of values) assert.throws(()=>api.validateRecordingPolicy({...d,[field]:value},false,false,[]));
});
test('enable requires fresh capability, company acknowledgement and purpose but audible notice and consent are optional',async()=>{
 const api=await load();const d={...api.newRecordingPolicy(),enabled:true,scopes:['inbound'],purpose:'Atendimento',legal_basis:'contract',information_reference:'Política da empresa',notice_enabled:false};
 assert.doesNotThrow(()=>api.validateRecordingPolicy(d,true,true,[]));
 for(const patch of [{purpose:''},{legal_basis:null},{information_reference:''},{scopes:[]},{notice_enabled:true},{notice_enabled:true,notice_prompt_id:'other-company'}]) assert.throws(()=>api.validateRecordingPolicy({...d,...patch},true,true,[]));
 assert.throws(()=>api.validateRecordingPolicy(d,false,true,[]));assert.throws(()=>api.validateRecordingPolicy(d,true,false,[]));
 assert.doesNotThrow(()=>api.validateRecordingPolicy({...d,notice_enabled:true,notice_prompt_id:'own'},true,true,['own']));
});
test('save whitelists fields, binds organization and cannot enable after capability becomes unavailable',async()=>{
 const api=await load();const calls=[];let ready=false;
 const client={rpc(name,params){calls.push({name,params});return{abortSignal:async()=>({data:{runtime_ready:ready},error:null})}}};
 const scoped=api.createRecordingsApi(client,'own');const d={...api.newRecordingPolicy(),enabled:true,scopes:['internal'],purpose:'Quality',legal_basis:'legitimate_interest',information_reference:'Policy',notice_enabled:false,revision:'not-written',status:'applied'};
 await assert.rejects(scoped.save(d,true,[]));assert.equal(calls.length,1);ready=true;await scoped.save(d,true,[]);
 const saved=calls.at(-1);assert.equal(saved.params.p_organization_id,'own');assert.equal(saved.name,'pbx_save_recording_policy');assert.equal('revision' in saved.params.p_policy,false);assert.equal('status' in saved.params.p_policy,false);
});
test('playback bounds waits, aborts late responses, rejects foreign URLs and redacts server errors',async()=>{
 const api=await load();let resolve;const c=new AbortController();const calls=[];
 const client={functions:{invoke(name,options){calls.push({name,options});return new Promise(r=>resolve=r)}}};
 const pending=api.createRecordingsApi(client,'own',c.signal).playback('row','https://own.supabase.co');c.abort();resolve({data:{url:'https://own.supabase.co/storage/v1/object/sign/pbx-call-recordings/file?token=secret'},error:null});await assert.rejects(pending);
 assert.equal(calls[0].name,'union-pbx-recording-access');assert.deepEqual(calls[0].options.body,{recording_id:'row'});assert.ok(calls[0].options.signal.aborted);
 for(const result of [{data:{url:'https://foreign.example/file?token=secret'}},{error:{message:'token=secret'}}]) await assert.rejects(api.createRecordingsApi({functions:{invoke:async()=>result}},'own').playback('row','https://own.supabase.co'),e=>!e.message.includes('secret'));
});
test('recordings UI parses and keeps policy, playback permissions and tenant lifecycle separate',async()=>{
 const page=readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx','utf8');await transformWithEsbuild(page,'UnionPbxRecordingsPage.tsx',{loader:'tsx'});
 assert.match(page,/hasPermission\('pbx.recordings.manage'\)/);assert.match(page,/hasPermission\('pbx.recordings.view'\)/);assert.match(page,/const canUpload = manage && hasPermission\('pbx.manage'\)/);assert.equal((page.match(/hasPermission\('pbx.manage'\)/g)||[]).length,1);assert.match(page,/if \(!manage && !view\) return/);assert.match(page,/if\(!canUpload\|\|!manage\|\|/);assert.match(page,/if\(!view\|\|row\.status/);assert.match(page,/\$\{manage\}:\$\{view\}:\$\{canUpload\}:\$\{canSeeCustomers\}/);
 assert.match(page,/key=\{`\$\{activeOrganizationId\}/);assert.match(page,/controller\.abort\(\); scope\.current = null;/);assert.match(page,/media\.pause\(\)/);assert.match(page,/audio\.current\.pause\(\)/);assert.match(page,/removeAttribute\('src'\)/);assert.doesNotMatch(page,/autoPlay|\.storage\./);
 const app=readFileSync('src/app/Admin.tsx','utf8');assert.match(app,/route.subpage === "gravacoes"/);assert.match(app,/canAccessPbxRecordings \? <UnionPbxRecordingsPage/);
 const phone=readFileSync('src/features/telephony/presentation/UnionPbxToolPage.tsx','utf8');assert.match(phone,/section === "gravacoes"\) onRecordings\?\.\(\)/);assert.match(phone,/canRecordings=\{Boolean\(onRecordings\)\}/);assert.equal((app.match(/<UnionPbxToolPage/g)||[]).length,1);
 assert.match(app,/const canAccessPbxModule = canAccessPbxTool \|\|/);
 assert.match(app,/isPageOpen=\{activeTab === "tools" && route.resourceId === "union-pbx"\}/);
 assert.match(app,/\{canAccessPbxTool && user\?\.id && activeOrganizationId &&/);
});

test('recording list is server-paginated and both playback and download use authorized media',async()=>{
 const page=readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx','utf8');
 const api=await load();const calls=[];const client={rpc(name,params){calls.push({name,params});return{abortSignal:async()=>({data:{rows:[],total:0},error:null})}}};
 assert.deepEqual(await api.createRecordingsApi(client,'own').search('301',2,10),{rows:[],total:0});assert.equal(calls[0].name,'pbx_search_recordings_v2');assert.equal(calls[0].params.p_organization_id,'own');assert.equal(calls[0].params.p_search,'301');assert.equal(calls[0].params.p_page,2);
 for(const snippet of ['AdminSubsectionTabs<Tab>','label:\'Geral\'','label:\'Gravação\'','Buscar por número, cliente, ramal ou funcionário','PaginationBar','downloadBlobFile','extension_number','employee_name','contact_name'])assert.ok(page.includes(snippet),snippet);
});

test('recording duration and modal layout use shared components',async()=>{const api=await load();assert.equal(api.formatRecordingDuration(139.74000000000001),'2min 19s');assert.equal(api.formatRecordingDuration(3661),'1h 01min 01s');assert.equal(api.formatRecordingDuration(12.4),'12s');const page=readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx','utf8');for(const snippet of ['PbxSettingsFooter','<AdminCard square className=','showFilteredTotal={false}','preparePbxPrompt','playOnLoad','variant="tertiary"','Cliente / Número'])assert.ok(page.includes(snippet),snippet);});

test('customer and PABX recordings reuse the CRM audio player while only the customer table scrolls progressively',async()=>{
 const customer=readFileSync('src/features/customers/presentation/CustomerRecordings.tsx','utf8');
 const page=readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx','utf8');
 const player=readFileSync('src/shared/ui/admin/AdminRecordingPlayer.tsx','utf8');
 for(const [name,source] of [['customer',customer],['page',page],['player',player]])await transformWithEsbuild(source,name+'.tsx',{loader:'tsx'});
 for(const source of [customer,page]){assert.match(source,/<AdminRecordingPlayer /);assert.doesNotMatch(source,/<audio[^>]*\bcontrols\b/);}
 assert.match(customer,/useInfiniteQuery/);assert.match(customer,/<AdminProgressiveTable /);assert.match(customer,/p_page_size:PAGE_SIZE/);assert.match(customer,/abortSignal\(signal\)/);
 assert.match(customer,/h-\[min\(560px/);assert.match(customer,/bg-gradient-to-t from-card to-transparent/);
 assert.match(page,/<PaginationBar /);assert.doesNotMatch(page,/<AdminProgressiveTable /);
 assert.match(player,/media\.currentTime/);assert.match(player,/media\.volume/);assert.match(player,/media\.pause\(\)/);assert.match(player,/removeAttribute\("src"\)/);
 assert.match(player,/aria-label="Posição da gravação"/);assert.match(player,/aria-label="Volume da gravação"/);assert.match(player,/Forma de onda ilustrativa/);
 assert.doesNotMatch(player,/<audio[^>]*\bcontrols\b/);
});


test('recordings table plays inline with one persistent player and queries only on demand',()=>{
 const page=readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx','utf8');
 assert.doesNotMatch(page,/<AdminDialog/);
 assert.match(page,/playerRow\?\.id===row.id&&playing\?<Pause/);
 assert.match(page,/if\(media.paused\)/);
 assert.match(page,/playOnLoad onPlayingChange=\{setPlaying\}/);
 assert.match(page,/enabled:view&&tab==='recordings',staleTime:0,refetchOnMount:'always'/);
 assert.match(page,/refetchInterval:false,refetchOnWindowFocus:false,refetchOnReconnect:false/);
 const customer=readFileSync('src/features/customers/presentation/CustomerRecordings.tsx','utf8');
 assert.match(customer,/refetchOnMount:'always',refetchInterval:false,refetchOnWindowFocus:false,refetchOnReconnect:false/);
 assert.match(customer,/{open&&<AdminDialog/);
 assert.match(customer,/{open\?list:/);
 const modal=readFileSync('src/features/telephony/presentation/UnionPbxSettingsDialog.tsx','utf8');
 assert.match(modal,/{authorized&&section\?/);
 assert.match(modal,/<AdminModalMenu/);
 assert.match(modal,/section==="gravacoes"\?<Recordings/);
 assert.match(page,/Atualizar gravações/);
});

 test('recordings modal keeps the table as the only vertical scroller on the recordings tab',()=>{
 const page=readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx','utf8');
 const dialog=readFileSync('src/features/telephony/presentation/UnionPbxSettingsDialog.tsx','utf8');
 assert.ok(page.includes('min-h-0 flex-1 overflow-auto overscroll-contain'));
 assert.ok(dialog.includes('!pt-0 !overflow-hidden flex flex-col'));
 assert.ok(page.includes('absolute inset-x-0 top-full'));
 assert.ok(page.includes('countTone:'));assert.ok(page.includes('aria-label="Limpar filtros"'));
 assert.doesNotMatch(page,/Aplicar filtros|Total de gravações:/);
 });

test('recordings dialog respects shell height and General retains intrinsic height',()=>{
 const page=readFileSync('src/features/telephony/presentation/UnionPbxRecordingsPage.tsx','utf8');
 const dialog=readFileSync('src/features/telephony/presentation/UnionPbxSettingsDialog.tsx','utf8');
 assert.ok(dialog.includes('fixedRecordings=section==="gravacoes"&&recordingsTab'));
 assert.ok(dialog.includes('min(740px,calc(100dvh_-_var(--admin-shell-header-height,4rem)'));
 assert.ok(dialog.includes('onRecordingsTabChange={setRecordingsTab}'));
 assert.ok(page.includes("onRecordingsTabChange?.(tab==='recordings')"));
 assert.ok(page.includes("embedded&&tab==='recordings'"));
 assert.doesNotMatch(dialog,/!max-h-\[calc\(100dvh-1\.5rem\)\]/);
});


test('limites da Union: ilimitado só quando autorizado; expiração infinita é texto, não data', async () => {
  const api = await load();
  const draft = api.newRecordingPolicy();
  const unlimited = { ...api.DEFAULT_RECORDING_LIMITS, retention_max_days: null, storage_max_bytes: null };
  assert.throws(() => api.validateRecordingPolicy({ ...draft, retention_unlimited: true }, false, false, []), /Confira os limites/);
  assert.throws(() => api.validateRecordingPolicy({ ...draft, storage_unlimited: true }, false, false, []), /Confira os limites/);
  assert.doesNotThrow(() => api.validateRecordingPolicy({ ...draft, retention_unlimited: true, storage_unlimited: true }, false, false, [], unlimited));
  assert.doesNotThrow(() => api.validateRecordingPolicy({ ...draft, retention_days: 3650, quota_bytes: 50 * 1024 ** 3 }, false, false, [], unlimited));
  assert.throws(() => api.validateRecordingPolicy({ ...draft, enabled: true }, true, true, [], { ...unlimited, allowed: false }));
  assert.equal(api.formatExpiry('infinity'), 'Sem expiração automática');
  assert.equal(api.formatExpiry(null), '—');
  assert.equal(api.estimateRecordingHours(null), null);
  assert.equal(api.estimateRecordingHours(16000 * 3600 * 2), 2);
  const sent = api.recordingPolicyPayload({ ...draft, retention_unlimited: true, notice_prompt_id: null });
  assert.equal(sent.retention_unlimited, true);
  assert.equal(sent.storage_unlimited, false);
});

test('limites de gravação: nada é habilitado, apagado ou expirado pela publicação; banco decide', () => {
  const migration = readFileSync('supabase/migrations/20261231230000_pbx_recording_limits.sql', 'utf8');
  const top = migration.slice(0, migration.indexOf('create function private.pbx_recording_plan_bytes'));
  assert.doesNotMatch(top, /update public\.pbx_recording_policies|update public\.pbx_call_recordings|delete from/i);
  assert.ok(migration.includes("then new.expires_at := 'infinity'; end if;"), 'sem expiração só após o envio concluído');
  const bridge = readFileSync('supabase/functions/union-pbx-agent/index.ts', 'utf8');
  assert.ok(bridge.includes("['company','platform','revoked'].includes(r.blocked)") && bridge.includes("'pbx_note_recording_cleanup'"));
  const access = readFileSync('supabase/functions/union-pbx-recording-access/index.ts', 'utf8');
  assert.ok(access.includes("metadata?.expires_at==='infinity'?Infinity"));
  const admin = readFileSync('src/features/integrations/presentation/PlatformIntegrationsPage.tsx', 'utf8');
  assert.match(admin, /recordingLimitsOpen && canAdministerPbx && <PbxRecordingLimitsDialog/);
});

test('rascunho acompanha limite reduzido pela Union e prazo das sem expiração exige confirmação', async () => {
  const api = await load();
  const saved = { ...api.newRecordingPolicy(), retention_unlimited: true, storage_unlimited: true, retention_days: 3650, quota_bytes: 50 * 1024 ** 3, max_duration_seconds: 7200 };
  const fitted = api.fitRecordingPolicy(saved, { ...api.DEFAULT_RECORDING_LIMITS, retention_max_days: 30, storage_max_bytes: 0, max_duration_seconds: 600 });
  assert.deepEqual([fitted.retention_unlimited, fitted.retention_days, fitted.storage_unlimited, fitted.quota_bytes, fitted.max_duration_seconds], [false, 30, false, 67108864, 600]);
  const kept = api.fitRecordingPolicy(saved, { ...api.DEFAULT_RECORDING_LIMITS, retention_max_days: null, storage_max_bytes: null });
  assert.deepEqual(kept, saved);
  const dialog = readFileSync('src/features/telephony/presentation/PbxRecordingExpire.tsx', 'utf8');
  assert.ok(dialog.includes('apply(days, false)') && dialog.includes('onConfirm={() => apply(days, true)'));
});
