import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read=path=>readFileSync(path,"utf8");

/** Only a scoped, non-secret reconnect flag may survive a page reload. */
function assertPbxIntentStorageOnly(source) {
  assert.doesNotMatch(source, /localStorage|service_role|SUPABASE_SERVICE_ROLE_KEY/i);
  const allowed = [
    'sessionStorage.getItem(key)',
    'sessionStorage.setItem(key, "1")',
    'sessionStorage.removeItem(key)',
  ];
  let remainder = source;
  for (const call of allowed) {
    assert.equal(remainder.split(call).length, 2, "Expected exactly one scoped flag operation: " + call);
    remainder = remainder.replace(call, "");
  }
  assert.doesNotMatch(remainder, /sessionStorage/);
  assert.ok(source.includes('return Boolean(key && sessionStorage.getItem(key) === "1")'));
  assert.ok(source.includes('if (enabled) sessionStorage.setItem(key, "1"); else sessionStorage.removeItem(key)'));
  assert.ok(source.includes('if (!key) return;'));
  assert.ok(source.includes('if (!token || !userId || !organizationId) return null;'));
  assert.ok(source.includes(').session_id;'));
  assert.ok(source.includes('`union-pbx:intent:${userId}:${organizationId}:${sessionId}`'));
  assert.ok(source.includes('pbxSessionKey(authSession?.access_token, user?.id, activeOrganizationId)'));
  assert.ok(source.includes('writePbxIntent(intentKey, false)'));
  assert.ok(source.includes('if (username !== SIP_USER && navigator.locks) writePbxIntent(intentKey, true)'));
  assert.ok(source.includes('!navigator.locks || !readPbxIntent(intentKey)'));
  assert.ok(source.includes('acquireManagedPbxCredentials('));
  assert.ok(source.includes('await startSip(sip.username,sip.password,generation)'));
}


test("Pedidos Avulsos e Painel do Técnico ficam no hub CRM da Union",async()=>{
  const hub=read("src/features/admin-shell/presentation/PlatformCrmHub.tsx");
  const sidebar=read("src/features/admin-shell/presentation/AdminSidebar.tsx");
  const app=read("src/app/Admin.tsx");
  assert.match(hub,/customerRequests: "Registre/);
  assert.match(hub,/technicianPanel: "Consulte/);
  assert.match(hub,/"customerRequests",[\s\S]*"technicianPanel"/);
  assert.match(sidebar,/isPlatformOperatorOrganization && \["technicianPanel", "customerRequests"\]\.includes\(item\.id\)/);
  assert.match(sidebar,/onNavigate\(item\.id as AdminTab\)/);
  assert.match(app,/activeTab === "customerRequests" \|\| activeTab === "technicianPanel"/);
  assert.match(app,/crmMode: true/);
  assert.match(app,/showCrmBackToolbar && <AdminStickyToolbar/);
  assert.match(app,/>Voltar para CRM<\/BtnSecondary>/);
  assert.match(app,/<Route path="customer-requests\/\*"/);
  assert.match(app,/<Route path="technician-panel\/\*"/);
  for(const [path,source] of [
    ["PlatformCrmHub.tsx",hub],["AdminSidebar.tsx",sidebar],["Admin.tsx",app]
  ]) assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code.length>200,path);
});

test("o menu das empresas parceiras não é alterado pelo filtro exclusivo da Union",()=>{
  const sidebar=read("src/features/admin-shell/presentation/AdminSidebar.tsx");
  const nav=read("src/features/admin-shell/navigation-config.ts");
  assert.match(nav,/\{ id: "customerRequests", label: "Pedidos Avulsos"/);
  assert.match(nav,/\{ id: "technicianPanel", label: "Painel do Técnico"/);
  assert.match(sidebar,/!\(isPlatformOperatorOrganization/);
});

test("PABX Union permanece montado ao navegar e encerra em troca de empresa ou usuario", async () => {
  const app = read("src/app/Admin.tsx");
  const phone = read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  assert.match(app, /const canAccessPbxTool = \(isPlatformOperatorOrganization \|\| hasModule\("pbx"\)\) && hasPermission\("pbx.view"\)/);
  assert.match(app, /const toolsContent = route.resourceId === "union-pbx"[\s\S]*?route\.subpage === "ramais"/);
  const workspaceEnd = app.indexOf("</RetainedAdminWorkspace>");
  const phoneMount = app.indexOf("<UnionPbxToolPage", workspaceEnd);
  assert.ok(workspaceEnd > 0 && phoneMount > workspaceEnd, "softphone deve ficar fora da rota retida");
  assert.match(app, /key=\{\`\$\{user.id\}:\$\{activeOrganizationId\}\`\}/);
  assert.match(app, /isPageOpen=\{activeTab === "tools" && route.resourceId === "union-pbx"\}/);
  assert.match(phone, /<audio ref=\{remoteAudioRef\}/);
  assert.match(phone, /!isPageOpen && \(displayRegistration !== "offline" \|\| callState !== "idle"\)/);
  assert.match(phone, /const displayRegistration:RegistrationState=connectedElsewhere\?"registered"/);
  assert.match(phone, /const registeredAndIdle = registration === "registered"/);
  const floating=read("src/features/telephony/presentation/UnionPbxFloatingPhone.tsx");
  assert.match(phone, /<UnionPbxFloatingPhone/);
  assert.match(phone, /\{dialerContent\}<\/UnionPbxFloatingPhone>/);
  assert.match(floating, /callState!=="idle"/);
  assert.match(floating, /setExpanded\(true\)/);
  assert.doesNotMatch(floating, />Desconectar</);
  assert.match(phone, /sessionRef.current\?\.terminate\(\)/);
  assert.match(phone, /uaRef.current\?\.stop\(\)/);
  assertPbxIntentStorageOnly(phone);
  assert.ok((await transformWithEsbuild(phone, "UnionPbxToolPage.tsx", {loader:"tsx"})).code.length>200);
});


test("gerenciador de ramais é isolado da telefonia ativa e protegido por permissão",async()=>{
  const app=read("src/app/Admin.tsx");
  const manager=read("src/features/telephony/presentation/UnionPbxExtensionsPage.tsx");
  assert.match(app,/canManagePbxTool = canAccessPbxTool && hasPermission\("pbx.manage"\)/);
  assert.match(app,/route.subpage === "ramais"/);
  assert.match(app,/<UnionPbxExtensionsPage onBack=/);
  assert.match(app,/onManage=\{canManagePbxTool/);
  assert.match(manager,/\.from\("pbx_extensions"\)/);
  assert.match(manager,/\.eq\("organization_id", activeOrganizationId\)/);
  assert.match(manager,/Aguardando ativação na VPS/);
  assert.match(manager,/Legado protegido/);
  assert.doesNotMatch(manager,/SIP_PASSWORD|FVX_PASSWORD|service_role/);
  assert.ok((await transformWithEsbuild(manager,"UnionPbxExtensionsPage.tsx",{loader:"tsx"})).code.length>200);
});


test("a ponte assinada do PABX não exige portas públicas, credenciais FVX ou service role no navegador", async () => {
  const panel=read("src/features/telephony/presentation/PbxManualRecoveryPanel.tsx");
  const statusPanel=read("src/features/telephony/presentation/UnionPbxAgentPanel.tsx");
  const manager=read("src/features/telephony/presentation/UnionPbxExtensionsPage.tsx");
  const edge=read("supabase/functions/union-pbx-agent/index.ts");
  const worker=read("scripts/union-pbx-agent/agent.py");
  assert.doesNotMatch(manager, /<UnionPbxAgentPanel/);
  assert.match(read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx"), /<UnionPbxAgentPanel key=\{activeOrganizationId\} organizationId=\{activeOrganizationId\}/);
  assert.match(panel, /\.rpc\("pbx_register_agent"/);
  assert.match(panel, /\.rpc\("pbx_list_agents"/);
  assert.match(panel, /\.rpc\("pbx_disable_agent"/);
  assert.match(manager, /\.rpc\("pbx_retry_extension"/);
  assert.match(edge, /crypto\.subtle\.verify\("Ed25519"/);
  assert.match(edge, /\.lt\("last_sequence",seq\)/);
  assert.match(edge, /\.eq\("organization_id",agent\.organization_id\)/);
  assert.match(worker, /assert_no_calls\(\)/);
  assert.match(worker, /context=DIALPLAN_CONTEXT if PROFILE_ID is not None else 'union-internal'/);
  assert.match(worker, /module reload res_pjsip\.so/);
  assert.doesNotMatch(worker, /extensions\.d\/union-fvx\.conf/);
  assert.doesNotMatch(panel, /SUPABASE_SERVICE_ROLE_KEY|password=|private\.pem/);
  assert.doesNotMatch(statusPanel, /SUPABASE_SERVICE_ROLE_KEY|password=|private\.pem|pbx_register_agent/);
  assert.ok((await transformWithEsbuild(panel,"PbxManualRecoveryPanel.tsx",{loader:"tsx"})).code.length>200);
  assert.ok((await transformWithEsbuild(statusPanel,"UnionPbxAgentPanel.tsx",{loader:"tsx"})).code.length>200);
});


test("PABX vinculado ao funcionário usa segredo efêmero e preserva ramal 301",async()=>{
  const screen=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  const handoff=read("src/features/telephony/application/managed-browser-credentials.ts");
  const edge=read("supabase/functions/union-pbx-agent/index.ts");
  const agent=read("scripts/union-pbx-agent/agent.py");
  assert.match(screen,/useState\(isPlatformOperatorOrganization \? SIP_USER : ""\)/);
  assert.match(screen,/if \(!isPlatformOperatorOrganization\) return;/);
  assert.match(screen,/findMyManagedPbxExtension\(activeOrganizationId, controller.signal\)/);
  assert.match(screen,/acquireManagedPbxCredentials\(/);
  assert.match(screen,/startSip\(SIP_USER,password,generation\)/);
  // The managed extension connects through the simplified CRM dialog.
  assert.match(screen,/managedExtension&&!manualMode&&<AdminButton[\s\S]*?onClick=\{connectForPendingDial\}/);
  assert.match(screen,/const connectForPendingDial=\(\)=>\{[\s\S]*?armedDialRef.current=pendingDialRequest;\s*connectDirectly\(\);/);
  assert.match(screen,/if \(managedExtension && !manualMode && managedExtension.provisioning_status === "applied"\) \{\s*void connectManaged\(\); return;/);
  assert.match(handoff,/pbx_request_browser_login/);
  assert.match(handoff,/pbx_take_browser_login/);
  assert.match(handoff,/modulusLength:2048/);
  assert.match(handoff,/name:"RSA-OAEP"/);
  assert.match(handoff,/false,\["encrypt","decrypt"\]/);
  assert.match(edge,/action==="report_login"/);
  assert.match(edge,/\.eq\("organization_id",agent\.organization_id\)/);
  assert.match(agent,/rsa_padding_mode:oaep/);
  assert.match(agent,/encrypt_login_for_browser/);
  assert.doesNotMatch(handoff,/localStorage|sessionStorage|SUPABASE_SERVICE_ROLE_KEY/);
  assertPbxIntentStorageOnly(screen);
  assert.ok((await transformWithEsbuild(screen,"UnionPbxToolPage.tsx",{loader:"tsx"})).code.length>200);
  assert.ok((await transformWithEsbuild(handoff,"managed-browser-credentials.ts",{loader:"ts"})).code.length>200);
});


test("PABX chama somente numeros internos cadastrados, sem alterar discagem externa",async()=>{
  const screen=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  const agent=read("scripts/union-pbx-agent/agent.py");
  assert.match(screen,/type InternalDirectoryEntry/);
  assert.match(screen,/\.from\("pbx_extensions"\)/);
  assert.match(screen,/\.eq\("organization_id",activeOrganizationId\)/);
  assert.match(screen,/dialableNumbers\.has\(destination\)/);
  assert.match(screen,/sip:\$\{destination\}@\$\{SIP_HOST\}/);
  assert.match(screen,/const callInternal = \(\) =>/);
  assert.match(screen,/registration !== "registered"/);
  assert.match(agent,/DIALPLAN_CONTEXT = "union-pbx-local-extensions"/);
  assert.match(agent,/def install_internal_routes\(\):/);
  assert.match(agent,/def render_internal_routes\(overrides=None, recording_override=None\):/);
  assert.match(agent,/if recording is not None:raw=recording\.decorate\(runtime_api\(\),raw,'internal',recording_override\)/);
  assert.match(agent,/assert_no_calls\(\)/);
  assert.match(agent,/Dial\(PJSIP\/\{endpoint\},25\)/);
  assert.doesNotMatch(agent,/Dial\(PJSIP\/union-fvx/);
  assert.ok((await transformWithEsbuild(screen,"UnionPbxToolPage.tsx",{loader:"tsx"})).code.length>200);
});


test("PABX Union: filas da empresa nunca redirecionam FVX automaticamente",async()=>{
  const app=read("src/app/Admin.tsx");
  const page=read("src/features/telephony/presentation/UnionPbxQueuesPage.tsx");
  const phone=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  const edge=read("supabase/functions/union-pbx-agent/index.ts");
  const agent=read("scripts/union-pbx-agent/agent.py");
  assert.match(app,/route.subpage === "filas"/);
  assert.match(app,/canManagePbxTool \? <UnionPbxQueuesPage/);
  assert.match(app,/onManageQueues=\{canManagePbxTool/);
  const tabs=read("src/features/telephony/presentation/UnionPbxSectionTabs.tsx");
  assert.match(tabs,/label: "Filas"/);
  assert.match(phone,/onManageQueues\?\.\(\)/);
  assert.match(page,/hasPermission\("pbx.manage"\)/);
  assert.match(page,/\.eq\("organization_id",activeOrganizationId\)/);
  assert.match(page,/\.rpc\("pbx_save_queue"/);
  assert.match(page,/\.rpc\("pbx_retry_queue"/);
  assert.match(page,/teste as filas antes de configurar a linha externa/);
  assert.doesNotMatch(page,/\.rpc\("pbx_(?:save|apply|activate)_(?:inbound|universal|sip_trunk)/);
  assert.match(agent,/Testes internos das filas; a linha FVX nao e encaminhada aqui/);
  const queueJob=agent.split("def apply_queue_job(job,org_id):")[1].split("\ndef asterisk(")[0];
  assert.match(queueJob,/validate_queue_member_ownership\(job,org_id\)/);
  assert.match(queueJob,/_check_queue_reload\(names,numbers,old_fvx,changed_queue=job\)/);
  assert.doesNotMatch(queueJob,/write_atomic\((?:PJSIP_FILE|DIALPLAN_MAIN),|inbound_router\.|universal_apply_bundle\(/);
  assert.match(edge,/queue_jobs:queueJobs/);
  assert.match(edge,/body.action==="report_queue"/);
  assert.match(edge,/\.eq\("organization_id",agent.organization_id\)/);
  assert.match(agent,/def install_queues\(\):/);
  assert.match(agent,/def apply_queue_job\(job,org_id\):/);
  assert.match(agent,/QUEUE_MAIN_INCLUDE =/);
  assert.match(agent,/assert_no_calls\(\)/);
  assert.doesNotMatch(agent,/extensions\.d\/union-fvx\.conf/);
  assert.doesNotMatch(page,/SUPABASE_SERVICE_ROLE_KEY|localStorage|sessionStorage/);
  assert.ok((await transformWithEsbuild(page,"UnionPbxQueuesPage.tsx",{loader:"tsx"})).code.length>200);
});


test('monitoramento PBX usa uma assinatura realtime por empresa e telemetria assinada',async()=>{
  const page=read('src/features/telephony/presentation/UnionPbxQueuesPage.tsx');
  const live=read('src/features/telephony/presentation/UnionPbxQueueLiveStatus.tsx');
  const agent=read('scripts/union-pbx-agent/agent.py');
  const edge=read('supabase/functions/union-pbx-agent/index.ts');
  assert.ok(page.includes('usePbxQueueLive('));
  assert.ok(page.includes('<QueueLiveDetails'));
  assert.ok(live.includes('pbx_queue_live_status'));
  assert.ok(live.includes('removeChannel(channel)'));
  assert.ok(live.includes('ACTIVE_WINDOW_MS = 95_000'));
  assert.ok(agent.includes('def gather_queue_telemetry()'));
  assert.ok(agent.includes('capabilities=runtime_capability(protocol)'));
  assert.ok(agent.includes('signed_request({"action":"poll", "telemetry": telemetry, **capabilities})'));
  assert.ok(agent.includes('protocol, availability_processor = availability_capability()'));
  assert.ok(edge.includes('telemetry.length <= 10'));
  assert.ok(edge.includes('agent.organization_id'));
  assert.ok(!live.includes('SUPABASE_SERVICE_ROLE_KEY'));
  assert.ok((await transformWithEsbuild(live,'UnionPbxQueueLiveStatus.tsx',{loader:'tsx'})).code.length>200);
});


test("entrada FVX: planejar destino sem acionar Asterisk ou publicar troca automaticamente",async()=>{
  const app=read("src/app/Admin.tsx");
  const phone=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  const page=read("src/features/telephony/presentation/UnionPbxInboundPage.tsx");
  const sql=read("supabase/migrations-archive/20261104141218_pbx_inbound_route_plan_inert.sql");
  const agent=read("scripts/union-pbx-agent/agent.py");
  const edge=read("supabase/functions/union-pbx-agent/index.ts");
  assert.match(app,/route.subpage === "entrada"/);
  assert.match(app,/canManagePbxTool && isPlatformOperatorOrganization \? <UnionPbxInboundPage/);
  assert.match(app,/onManageInbound=\{canManagePbxTool/);
  const tabs=read("src/features/telephony/presentation/UnionPbxSectionTabs.tsx");
  assert.doesNotMatch(tabs,/label: "Entrada FVX"/);
  const settings=read("src/features/telephony/presentation/UnionPbxSettingsDialog.tsx");
  assert.match(settings,/onOpenInbound=\{canManageInbound\?/);
  assert.match(settings,/label:"Entrada FVX"/);
  assert.match(phone,/onManageInbound\?\.\(\)/);
  assert.match(page,/hasPermission\("pbx.manage"\)/);
  assert.match(page,/\.eq\("organization_id",activeOrganizationId\)/);
  assert.match(page,/\.rpc\("pbx_save_inbound_route_plan"/);
  assert.match(page,/Salvar planejamento/);
  assert.match(page,/Nenhuma alteração foi aplicada à VPS/);
  assert.match(sql,/public\.pbx_inbound_route_plans/);
  assert.match(sql,/private\.is_platform_organization/);
  assert.match(sql,/private\.has_organization_permission\(p_organization_id,'pbx.manage'\)/);
  assert.match(sql,/provisioning_status='applied'/);
  assert.doesNotMatch(edge,/pbx_inbound_route_plans|report_inbound/);
  assert.doesNotMatch(agent,/union-fvx-router|inbound-enable/);
  assert.doesNotMatch(page,/SUPABASE_SERVICE_ROLE_KEY|localStorage|sessionStorage/);
  assert.ok((await transformWithEsbuild(page,"UnionPbxInboundPage.tsx",{loader:"tsx"})).code.length>200);
});

