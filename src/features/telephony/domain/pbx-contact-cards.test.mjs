import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read = path => readFileSync(path, "utf8");

test("PBX formats Brazilian numbers without changing internal extensions", async () => {
  const filename = "src/features/telephony/domain/pbx-display.ts";
  const {code} = await transformWithEsbuild(read(filename), filename, {loader:"ts",format:"esm"});
  const {formatPbxNumber} = await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  assert.equal(formatPbxNumber("5511999888777"), "(11) 99988-8777");
  assert.equal(formatPbxNumber("11999888777"), "(11) 99988-8777");
  assert.equal(formatPbxNumber("1133332222"), "(11) 3333-2222");
  assert.equal(formatPbxNumber("301"), "301");
  assert.equal(formatPbxNumber("079988037605"), "(79) 98803-7605");
});

test("operator has Estado column, missed callback, cached avatar fallback and contact history", async () => {
  const path="src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx";
  const content=read(path);
  for (const label of ['Estado</th>','<PbxContactActivity','onReturnCall(number)','usePbxSavedContactCards',
    'brokenAvatar','onError={() => setBrokenAvatar','<CallOutcomeIcon','PhoneMissed','PhoneOutgoing','PhoneIncoming']) {
    assert.ok(content.includes(label), label);
  }
  assert.doesNotMatch(content, /<th[^>]*>Situação<\/th>/);
  assert.ok((await transformWithEsbuild(content,path,{loader:"tsx"})).code.length > 100);
});

test("activity timeline is tenant scoped, only queries on selection, returns missed calls", async () => {
  const path="src/features/telephony/presentation/PbxContactActivity.tsx";
  const content=read(path);
  for (const value of ['organizationId','loadCallHistory','useQuery','Consultando histórico...','Histórico com o contato',
    'Ver tudo','onDialNumber?.(numberToCall)','callBusy','callDuration']) {
    assert.ok(content.includes(value), value);
  }
  assert.ok((await transformWithEsbuild(content,path,{loader:"tsx"})).code.length>100);
});

test("PABX reuses CRM query cache for history and customer details without leaking tenants", async () => {
  const activity=read("src/features/telephony/presentation/PbxContactActivity.tsx");
  const context=read("src/features/telephony/presentation/PbxCrmContactPanel.tsx");
  const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
  const history=read("src/features/telephony/presentation/UnionPbxHistoryPage.tsx");
  const directory=read("src/features/telephony/presentation/PbxContactDirectory.tsx");
  for(const file of [activity,context,operator,history,directory]){
    assert.match(file,/use(?:Infinite)?Query/);
    assert.match(file,/staleTime: (?:5 \* 60_000|30_000)/);
    assert.match(file,/user\?\.id/);
    assert.match(file,/(?:organizationId|activeOrganizationId)/);
  }
  assert.match(activity,/queryClient\.invalidateQueries/);
  assert.match(operator,/queryClient\.invalidateQueries/);
  assert.match(history,/queryClient\.invalidateQueries/);
  assert.match(directory,/queryClient\.invalidateQueries/);
  assert.match(context,/formatPbxNumber\(customer\.phone/);
  assert.match(context,/formatPbxNumber\(customer\.whatsapp/);
  assert.ok(context.includes("Nenhuma OS encontrada."));
  assert.doesNotMatch(context,/title=\{customer\.name\}>\{customer\.name\}/);
  for(const path of ["src/features/telephony/presentation/PbxContactActivity.tsx",
    "src/features/telephony/presentation/PbxCrmContactPanel.tsx",
    "src/features/telephony/presentation/UnionPbxHistoryPage.tsx"]){
    assert.ok((await transformWithEsbuild(read(path),path,{loader:"tsx"})).code.length>100);
  }
});

test("server grants cached-only lookup solely to service role and validates pbx access", () => {
  const sql=read("supabase/migrations-archive/20261112132333_pbx_cached_contact_cards_by_phone_v1.sql");
  const auth=read("supabase/migrations-archive/20261112132512_pbx_contact_access_v1.sql");
  const edge=read("supabase/functions/union-pbx-contact-cards/index.ts");
  assert.match(sql,/revoke all on function public\.pbx_resolve_cached_contacts_v1\(uuid,text\[\]\) from public, anon, authenticated/);
  assert.match(sql,/grant execute on function public\.pbx_resolve_cached_contacts_v1\(uuid,text\[\]\) to service_role/);
  assert.match(auth,/private\.pbx_has_permission\(p_organization_id, 'pbx.view'\)/);
  assert.match(edge,/scoped\.rpc\("pbx_contact_access_v1"/);
  assert.match(edge,/admin\.rpc\("pbx_resolve_cached_contacts_v2"/);
  assert.match(edge,/\.createSignedUrl\(path,3600\)/);
  assert.doesNotMatch(edge,/signedBridge\(|cachedWhatsAppAvatar\(|presence_subscribe/);
  assert.ok(edge.length < 18000);
  assert.match(edge,/action==="save"/);
  assert.match(edge,/action==="list"/);
  assert.match(edge,/code:"already_crm"/);
});

test("identity lookup deduplicates visible numbers and expires signed-photo memo", async () => {
  const path="src/features/telephony/application/pbx-saved-contact-cards.ts";
  const content=read(path);
  assert.match(content,/Array\.from\(new Set/);
  assert.match(content,/fresh\.slice\(i\*12,\(i\+1\)\*12\)/);
  assert.match(content,/CACHE_FOUND_MS = 15/);
  assert.match(content,/AbortController/);
  assert.match(content,/union-pbx-contact-cards/);
  assert.ok((await transformWithEsbuild(content,path,{loader:"ts"})).code.length>100);
});


test("PBX uses icon-only call controls with hold and resume colors and an expandable transfer picker", async () => {
  const path = "src/features/telephony/presentation/UnionPbxCallActions.tsx";
  const source = read(path);
  for (const phrase of ["Controles da ligação", "Silenciar microfone", "Ativar microfone",
    "Colocar em espera", "Retomar chamada", "Transferir chamada", "Desligar",
    "bg-amber-500/10", "bg-emerald-500/10", "transferOpen", "AdminSelect",
    "onHangup", "onMute"]) assert.ok(source.includes(phrase), phrase);
  assert.doesNotMatch(source, /Chamada em espera/);
  assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code.length > 100);
});

test("PBX opens finished calls rather than first row, and direct dial/save actions are adjacent", () => {
  const source=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
  const phone=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  assert.doesNotMatch(source, /results\[0\]\?\.id/);
  assert.match(source,/completedHandledRef/);
  assert.match(source,/setSelectedId\(matching\.id\)/);
  assert.match(source,/onReturnCall\(selectedNumber\)/);
  assert.match(source,/Salvar contato/);
  assert.match(source,/Editar/);
  assert.doesNotMatch(source,/Contato salvo no PABX/);
  assert.match(phone,/setCompletedCall\(previous/);
  assert.match(phone,/held \? "Em espera" : "Em ligação"/);
  assert.match(phone,/formatPbxNumber\(remoteParty\)/);
});

test("PBX keeps recent table columns separate and does not refetch agenda on every tab change", async () => {
  const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
  const directory=read("src/features/telephony/presentation/PbxContactDirectory.tsx");
  const timeline=read("src/features/telephony/presentation/PbxContactActivity.tsx");
  assert.doesNotMatch(operator,/min-w-\[820px\]|overflow-x-auto/);
  assert.match(operator,/hidden w-full table-fixed xl:table/);
  assert.match(operator,/grid min-w-0 grid-cols-1 gap-2 md:grid-cols-2 xl:hidden/);
  assert.match(operator,/contactsVisited/);
  assert.match(operator,/mode==="contatos" \? "contents" : "hidden"/);
  assert.match(directory,/pending=\{loading\} pendingText="Consultando contatos\.\.\." pendingDelayMs=\{0\}/);
  assert.doesNotMatch(directory,/Sincronizando agenda/);
  assert.match(timeline,/queryKey: \["pbx", "contact-history"/);
  assert.match(timeline,/LoaderCircle size=\{15\}/);
  assert.doesNotMatch(timeline,/Carregando histórico/);
  for(const path of ["src/features/telephony/presentation/PbxContactDirectory.tsx",
    "src/features/telephony/presentation/PbxContactActivity.tsx"]) {
    assert.ok((await transformWithEsbuild(read(path),path,{loader:"tsx"})).code.length > 100);
  }
});

test("incoming phone resolves cached PBX name before call history exists and loads CRM context securely", async () => {
  const page=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  const workspace=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
  const cards=read("src/features/telephony/application/pbx-saved-contact-cards.ts");
  const edge=read("supabase/functions/union-pbx-contact-cards/index.ts");
  const panel=read("src/features/telephony/presentation/PbxCrmContactPanel.tsx");
  assert.match(cards,/\^0\(\?:55/);
  assert.match(page,/currentCallerCard\?\.name/);
  assert.match(page,/callerCard=\{queueDeferred\?undefined:currentCallerCard\}/);
  assert.match(page,/remoteParty=\{queueDeferred\?"":remoteParty\}/);
  assert.match(page,/grid grid-cols-2 gap-2.*Responder chamada recebida/);
  assert.match(workspace,/inCallNumber/);
  assert.match(workspace,/<PbxCrmContactPanel/);
  assert.match(edge,/action==="context"/);
  assert.match(edge,/permissions\.has\("customers\.view"\)/);
  assert.match(edge,/union_whatsapp_find_customer_by_phone/);
  assert.match(edge,/matches\.length!==1/);
  assert.match(edge,/permissions\.has\("orders\.details\.view"\)/);
  assert.doesNotMatch(edge,/WuzAPI\(/);
  assert.ok(edge.includes("crm_orders:orderResult.data||[]"));
  assert.ok(panel.includes("const orders = data.crm_orders ?? data.orders;"));
  assert.ok(panel.includes("orders: Array.isArray(orders) ? orders : []"));
  assert.ok((await transformWithEsbuild(panel,"PbxCrmContactPanel.tsx",{loader:"tsx"})).code.length>100);
});

test("own DID is not a verified inbound caller and cannot become a callback",async()=>{
 const path="src/features/telephony/domain/pbx-display.ts";
 const {code}=await transformWithEsbuild(read(path),path,{loader:"ts",format:"esm"});
 const {isOwnPbxLine}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
 assert.equal(isOwnPbxLine("+557931422005",["(79) 3142-2005"]),true);
 assert.equal(isOwnPbxLine("07931422005",["(79) 3142-2005"]),true);
 assert.equal(isOwnPbxLine("79988037605",["(79) 3142-2005"]),false);
 assert.equal(isOwnPbxLine("301",["301"]),false);
 const phone=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
 const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 assert.ok(phone.includes('session.direction === "incoming" && isOwnPbxLine'));
 assert.ok(operator.includes('row.direction==="inbound"&&isOwnPbxLine'));
 assert.ok(operator.includes("['unanswered','queue_unanswered','busy','failed'].includes(callOutcome(row)) && number"));
 assert.ok(operator.includes('row.direction==="inbound"&&isOwnPbxLine'));
});

test("PABX directory progressively reuses saved contact photographs and local-only fallback",async()=>{
  const directory=read("src/features/telephony/presentation/PbxContactDirectory.tsx");
  const edge=read("supabase/functions/union-pbx-contact-cards/index.ts");
  const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
  const visibility=read("src/features/telephony/presentation/usePbxVisibleContactNumbers.ts");
  assert.ok(directory.includes("data-pbx-contact-phone={key}"));
  assert.ok(operator.includes("cards={savedCards}"));
  assert.ok(operator.includes("...photoWindow.numbers"));
  assert.doesNotMatch(operator,/visibleRows\.map\(callNumber\)/);
  assert.ok(visibility.includes("IntersectionObserver"));
  assert.ok(visibility.includes('rootMargin:"120px 0px"'));
  assert.ok(visibility.includes("near.delete(row)"));
  assert.ok(visibility.includes('document.visibilityState==="hidden"'));
  assert.ok((await transformWithEsbuild(visibility,"usePbxVisibleContactNumbers.ts",{loader:"ts"})).code.length>100);
  assert.ok(directory.includes("all.slice(i*12,(i+1)*12)"));
  assert.ok(edge.includes('from("union_whatsapp_avatar_cache")'));
  assert.ok(edge.includes('from("sac_digital_contacts")'));
  assert.ok(edge.includes('.eq("organization_id",organization_id)'));
  assert.ok(edge.includes('data:image/jpeg;'));
  assert.ok((await transformWithEsbuild(directory,"PbxContactDirectory.tsx",{loader:"tsx"})).code.length>100);
});

test("PBX directory shows the server-side unique contact total, independent of list limits",()=>{
  const directory=read("src/features/telephony/presentation/PbxContactDirectory.tsx");
  const edge=read("supabase/functions/union-pbx-contact-cards/index.ts");
  assert.ok(edge.includes('admin.rpc("pbx_directory_page_v3"'));
  assert.ok(edge.includes('total_contacts:directory?.total??0'));
  assert.ok(directory.includes("Total de contatos:"));
  assert.ok(directory.includes("data.total_contacts??null"));
});

test("Missed queue calls are red and only after-hours calls are amber across history views", async()=>{
 const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 const contact=read("src/features/telephony/presentation/PbxContactActivity.tsx");
 const expression=operator.split(" const color=")[1].split(";")[0];
 const {code}=await transformWithEsbuild("export const tone=(status)=>"+expression,"tone.js",{loader:"js",format:"esm"});
 const {tone}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
 for(const [status,color] of Object.entries({answered:"emerald",unanswered:"red",queue_unanswered:"red",busy:"red",failed:"red",after_hours:"amber",holiday:"purple",ivr:"blue"})){
  assert.ok(tone(status).includes("text-"+color+"-600"),status);
 }
 assert.equal(tone("unconfirmed"),"text-muted-foreground");
 assert.ok(contact.includes("const outcome = callOutcome(row)"));
 assert.ok(contact.includes('outcome === "after_hours" ? "bg-amber-500/10 text-amber-600'));
 assert.ok(contact.includes('outcome === "queue_unanswered" ? PhoneOff : PhoneMissed'));
 assert.ok((await transformWithEsbuild(contact,"PbxContactActivity.tsx",{loader:"tsx"})).code.length>100);
});

 test("recent calls fit phones and tablets, with callback below status",()=>{
  const source=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
  assert.match(source,/className="flex min-w-0 max-w-full flex-wrap gap-2" role="group" aria-label="Filtrar chamadas"/);
  const cards=source.slice(source.indexOf('aria-label="Chamadas recentes em cartões"'),source.indexOf('Nenhuma chamada encontrada para esse filtro.'));
  assert.ok(cards.includes("grid-cols-[minmax(0,1fr)_auto]"));
  assert.ok(cards.includes('flex shrink-0 flex-col items-center gap-1.5'));
  assert.ok(cards.indexOf("<CallOutcomeIcon")>=0&&cards.indexOf("<CallOutcomeIcon")<cards.indexOf("onReturnCall(number)"));
  assert.ok(cards.includes('disabled={callState !== "idle" || !number}'));
 });

 test("PBX contacts persist from external calls and recordings use exact number permission scope",()=>{
 const sql=read("supabase/migrations-archive/20261214191054_pbx_contact_recordings_and_directory_repair.sql");
 assert.match(sql,/after insert or update of source,destination,direction on public\.pbx_call_logs/);
 assert.match(sql,/on conflict\(organization_id,phone_key\) do nothing/);
 assert.match(sql,/not private\.pbx_is_own_number_v3/);
 assert.match(sql,/private\.pbx_recording_permission\(p_organization_id,'pbx.recordings.view'\)/);
 assert.match(sql,/private\.pbx_phone_key_v3\(case when r.scope/);
 const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 const directory=read("src/features/telephony/presentation/PbxContactDirectory.tsx");
 for(const content of [operator,directory]){assert.match(content,/useInfiniteQuery/);assert.match(content,/<AdminProgressiveViewport/);assert.match(content,/<AdminProgressiveTable/);}
 assert.match(operator,/recordingsOpen&&canOpenContactRecordings&&activeOrganizationId&&detailsOpen&&isActive/);
 });


test("recent calls include persisted names before lazy photo requests and keep RLS",()=>{
 const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 const edge=read("supabase/functions/union-pbx-contact-cards/index.ts");
 const recent=edge.slice(edge.indexOf('if(action==="recent")'),edge.indexOf('if(action==="context")'));
 assert.ok(recent.includes('scoped.from("pbx_call_conversations")'));
 assert.ok(recent.includes('.eq("organization_id",organization_id)'));
 assert.ok(recent.includes('contact_name:identity?.display_name'));
 assert.ok(recent.includes('pbx_resolve_cached_contacts_v2'));
 assert.doesNotMatch(recent,/createSignedUrl|\.storage\./);
 assert.match(operator,/action:"recent"/);
 assert.match(operator,/row\.contact_name/);
 assert.match(operator,/w-\[100px\][^>]*>Ações/);
 assert.match(operator,/size-9 shrink-0 items-center justify-center rounded-lg/);
 assert.match(operator,/\.\.\.photoWindow\.numbers/);
});

test("PBX recordings navigate in the same modal and omit redundant number only for phone scope",async()=>{
 const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 const recordings=read("src/features/customers/presentation/CustomerRecordings.tsx");
 assert.ok(operator.includes("Gravações do contato"));
 assert.ok(operator.includes("Voltar aos detalhes do contato"));
 assert.match(operator,/headerActions=\{!recordingsOpen\?/);
 assert.match(operator,/canOpenContactRecordings&&<AdminButton/);
 assert.match(operator,/canLinkContactToOrder&&activeOrganizationId&&<AdminButton/);
 assert.ok(recordings.includes('phone?["Data / hora","Tipo","Duração","Funcionário","Ações"]'));
 assert.ok(recordings.includes("Nenhuma gravação encontrada para este contato."));
 assert.match(recordings,/q\.isError&&!rows\.length/);
 assert.match(recordings,/rows\.length>0&&<div className="shrink-0 space-y-1.5"/);
 for(const [name,source] of [["operator",operator],["recordings",recordings]])await transformWithEsbuild(source,name+".tsx",{loader:"tsx"});
});

test("PBX contact details keep fixed geometry and load paginated CRM lists on expansion",async()=>{
 const operator=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 const panel=read("src/features/telephony/presentation/PbxCrmContactPanel.tsx");
 const edge=read("supabase/functions/union-pbx-contact-cards/index.ts");
 const recordings=read("src/features/customers/presentation/CustomerRecordings.tsx");
 assert.ok(operator.includes('max-w-[760px] h-[min(680px,calc(100dvh_-_1.5rem))]'));
 assert.doesNotMatch(operator,/className=\{recordingsOpen\?/);
 assert.match(panel,/summary_only:true/);
 assert.match(panel,/useInfiniteQuery/);
 assert.match(panel,/<AdminProgressiveTable/);
 assert.match(panel,/panel,page:pageParam/);
 assert.match(panel,/<OrderImageThumb/);
 assert.match(panel,/<OrderImageLightbox/);
 assert.match(panel,/gte\("sort_order",500\).lt\("sort_order",1000\)/);
 assert.match(panel,/eq\("customer_id",customerId\)/);
 assert.match(panel,/<StatusBadge status=\{order.situation.name\} color=\{order.situation.color\}/);
 assert.match(edge,/panel==="orders"&&!canOrders/);
 assert.match(edge,/head:summaryOnly/);
 assert.match(edge,/equipments_total:equipmentResult.count/);
 assert.match(recordings,/inbound:"Entrada",outbound:"Saída"/);
 assert.match(recordings,/w-\[76px\] whitespace-nowrap/);
 for(const [name,source] of [["operator",operator],["panel",panel],["recordings",recordings]])await transformWithEsbuild(source,name+".tsx",{loader:"tsx"});
});


test("saved phone names share one tenant-scoped resolver and never require WhatsApp provider calls",async()=>{
 const sql=read("supabase/migrations-archive/20261214201805_shared_saved_contact_identity.sql");
 assert.match(sql,/private\.pbx_saved_identities_v4\(p_organization_id,null\)/);
 assert.match(sql,/private\.pbx_saved_identities_v4\(p_organization_id,coalesce/);
 assert.match(sql,/r\.audience='inbox'/);
 assert.match(sql,/c\.organization_id=p_org/);
 assert.match(sql,/c\.matches=1/);
 assert.match(sql,/private\.pbx_identity_name_v4\(c\.contact_name,c\.phone\)/);
 assert.match(sql,/public\.crm_saved_avatar_paths_v1/);
 assert.match(sql,/revoke all on function private\.pbx_identity_name_v4\(text,text\),private\.pbx_saved_identities_v4\(uuid,text\[\]\) from public,anon,authenticated/);
 assert.match(sql,/if crm\.customer_id is not null then/);
 const path="src/features/telephony/domain/pbx-contact-identity.ts";
 const {code}=await transformWithEsbuild(read(path),path,{loader:"ts",format:"esm"});
 const {preferredPbxContactIdentity:choose}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
 const phone="5579999991111";
 const crm={name:"Cliente confirmado",source:"crm"};
 const manual={name:"Nome manual",source:"pbx"};
 const wa={name:"Nome WhatsApp",source:"whatsapp"};
 const placeholder={name:"(79) 99999-1111",source:"pbx"};
 assert.deepEqual(choose(phone,placeholder,wa),wa);
 assert.deepEqual(choose(phone,wa,manual,crm),crm);
 assert.deepEqual(choose(phone,wa,manual),manual);
 assert.deepEqual(choose(phone,{name:phone,source:"whatsapp"},wa),wa);
 assert.deepEqual(choose(phone,wa,{name:"Nome antigo",source:"whatsapp"}),wa);
 assert.equal(choose(phone,placeholder,{name:"Contato WhatsApp",source:"whatsapp"}),null);
 for(const name of ["UnionPbxOperatorWorkspace","PbxContactDirectory"]){
  const source=read("src/features/telephony/presentation/"+name+".tsx");
  assert.match(source,/preferredPbxContactIdentity\(/);
  await transformWithEsbuild(source,name+".tsx",{loader:"tsx"});
 }
});
