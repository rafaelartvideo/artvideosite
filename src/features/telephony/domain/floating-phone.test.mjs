import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read=path=>readFileSync(path,"utf8").replaceAll("\r\n","\n");

test("mini-PABX uses the real dialer and never disconnects the SIP session from a quick control",async()=>{
  const floatingPath="src/features/telephony/presentation/UnionPbxFloatingPhone.tsx";
  const pagePath="src/features/telephony/presentation/UnionPbxToolPage.tsx";
  const floating=read(floatingPath),page=read(pagePath);
  for(const snippet of [
    "Mini-PABX Union","Expandir discador","Recolher mini-PABX",
    "Restaurar posição do mini-PABX","Arraste para mover o mini-PABX",
    "snapToEdge","setExpanded(true)","onPointerMove={pointerMove}",
    "onOpenFull","Ramal ",
  ]) assert.ok(floating.includes(snippet),snippet);
  assert.match(page,/dialer=\{isPageOpen \? dialerContent : null\}/);
  assert.match(page,/<UnionPbxFloatingPhone[\s\S]*?\{dialerContent\}<\/UnionPbxFloatingPhone>/);
  assert.equal((page.match(/<UnionPbxCallActions/g)||[]).length,1);
  assert.doesNotMatch(floating,/onClick=\{stop\}|>Desconectar</);
  assert.doesNotMatch(floating,/sipUser/);
  assert.match(page,/extension=\{ownNumber \?\? null\}/);
  assert.match(page,/item\.endpoint_name === sipUser/);
  assert.ok((await transformWithEsbuild(floating,floatingPath,{loader:"tsx"})).code.length>150);
  assert.ok((await transformWithEsbuild(page,pagePath,{loader:"tsx"})).code.length>150);
});


test("PABX header and dialer share the same connection button and selected extension",async()=>{
  const page=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  const workspace=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
  assert.match(page,/const \[connectionNumber, setConnectionNumber\] = useState<number \| null>\(null\)/);
  assert.match(page,/setConnectionNumber\(extension\.number\)/);
  assert.match(page,/setConnectionNumber\(301\)/);
  assert.match(page,/setConnectionNumber\(null\)/);
  assert.match(page,/const ownNumber = connectionNumber \?\?/);
  assert.match(page,/extensionLabel=\{ownNumber \? `Ramal \$\{ownNumber\}`/);
  assert.match(page,/extension=\{ownNumber \?\? null\}/);
  const path="src/features/telephony/presentation/PbxConnectionButton.tsx";
  const button=read(path);
  assert.match(page,/<PbxConnectionButton header status=\{displayRegistration\} extension=\{ownNumber\} checking=\{checkingManaged\}/);
  assert.match(page,/extensionNumber=\{ownNumber\} checkingConnection=\{checkingManaged\}/);
  assert.match(workspace,/<PbxConnectionButton status=\{connectionStatus\} extension=\{extensionNumber\} checking=\{checkingConnection\}/);
  assert.match(button,/border-amber-500\/30 bg-amber-500\/10 text-amber-700 dark:text-amber-300/);
  assert.match(button,/border-emerald-500\/25 bg-emerald-500\/10 text-emerald-700 dark:text-emerald-300/);
  for(const source of [page,workspace,button])assert.doesNotMatch(source,/border-orange-300 bg-orange-50 text-orange-700/);
  for(const [source,file] of [[button,path],[workspace,"src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx"],[page,"src/features/telephony/presentation/UnionPbxToolPage.tsx"]])await transformWithEsbuild(source,file,{loader:"tsx"});
});

test("mini-PABX and full panel share CRM and history below the active-call controls",async()=>{
  const floatingPath="src/features/telephony/presentation/UnionPbxFloatingPhone.tsx";
  const pagePath="src/features/telephony/presentation/UnionPbxToolPage.tsx";
  const panelPath="src/features/telephony/presentation/PbxCrmContactPanel.tsx";
  const floating=read(floatingPath),page=read(pagePath),panel=read(panelPath);
  assert.doesNotMatch(floating,/<PbxCrmContactPanel/);
  assert.match(page,/<PbxCrmContactPanel organizationId=\{activeOrganizationId\} phone=\{remoteParty\}/);
  assert.match(page,/<PbxContactActivity organizationId=\{activeOrganizationId\} number=\{remoteParty\}/);
  assert.match(page,/displayingCall && pbxContactPhoneKey\(remoteParty\)/);
  assert.match(page,/callKeypadExpanded \? "Recolher teclado de discagem" : "Expandir teclado de discagem"/);
  assert.match(page,/callState === "active" && callKeypadExpanded/);
  assert.match(panel,/hasPermission\("customers.view"\)/);
  assert.match(panel,/hasPermission\("orders.details.view"\)/);
  assert.doesNotMatch(page,/Internas: \{callModeLabel|Externas: \{callModeLabel/);
  assert.ok((await transformWithEsbuild(floating,floatingPath,{loader:"tsx"})).code.length>150);
  assert.ok((await transformWithEsbuild(page,pagePath,{loader:"tsx"})).code.length>150);
});

test("completed SIP sessions immediately release the dialer and new invites ring independently",async()=>{
  const pagePath="src/features/telephony/presentation/UnionPbxToolPage.tsx";
  const floatingPath="src/features/telephony/presentation/UnionPbxFloatingPhone.tsx";
  const page=read(pagePath),floating=read(floatingPath);
  assert.doesNotMatch(page,/incomingRetry|retryRef|INCOMING_RETRY_GRACE_MS|Aguardando novo toque/);
  assert.doesNotMatch(floating,/retrying|Aguardando novo toque/);
  assert.ok(page.includes('const displayingCall = callState !== "idle" && !queueDeferred;'));
  assert.match(page,/clearQueueReoffer\(\);queueOfferRef\.current=null;/);
  assert.ok(page.includes('const showIdleDialer = callState === "idle" || queueDeferred;'));
  assert.ok(page.includes('sessionRef.current = null;\n          setCallState("idle");'));
  assert.ok(page.includes('session.direction === "incoming" ? "incoming" : "dialing"'));
  assert.ok(page.includes('session.on("ended", () => finish(false));'));
  assert.ok(page.includes('session.on("failed", (event) => finish(true,event));'));
  assert.ok((await transformWithEsbuild(page,pagePath,{loader:"tsx"})).code.length>150);
  assert.ok((await transformWithEsbuild(floating,floatingPath,{loader:"tsx"})).code.length>150);
});

test("mini-PABX snaps to viewport edges, supports keyboard reposition and limits visual height",()=>{
  const floating=read("src/features/telephony/presentation/UnionPbxFloatingPhone.tsx");
  assert.match(floating,/const MARGIN = 12/);
  assert.match(floating,/const DEFAULT_MARGIN = 20/);
  assert.match(floating,/snapToEdge\(point,nodeRef\.current,toolbarClearance\)/);
  assert.match(floating,/window\.innerWidth/);
  assert.match(floating,/window\.innerHeight/);
  assert.match(floating,/event\.key==="Home"/);
  assert.match(floating,/max-h-\[calc\(100dvh-1\.5rem\)\]/);
  assert.match(floating,/overflow-y-auto/);
});

test("mini-PABX stays docked and within viewport after dial mode changes resize its height",async()=>{
  const floatingPath="src/features/telephony/presentation/UnionPbxFloatingPhone.tsx";
  const phonePath="src/features/telephony/presentation/UnionPbxToolPage.tsx";
  const floating=read(floatingPath);
  const phone=read(phonePath);
  assert.match(floating,/new ResizeObserver\(update\)/);
  assert.match(floating,/observer\?\.observe\(node\)/);
  assert.match(floating,/positionForDock\(dock,node,toolbarClearance\)/);
  assert.match(floating,/dockRef\.current=snapped\.dock/);
  assert.match(floating,/w-\[min\(430px,calc\(100vw-1\.5rem\)\)\]/);
  assert.match(floating,/w-\[min\(370px,calc\(100vw-1\.5rem\)\)\]/);
  assert.match(floating,/whitespace-nowrap text-xs font-bold/);
  assert.match(phone,/data-pbx-dial-mode="true"/);
  assert.match(phone,/border-primary bg-card text-primary ring-1 ring-inset ring-primary/);
  assert.ok((await transformWithEsbuild(floating,floatingPath,{loader:"tsx"})).code.length>150);
  assert.ok((await transformWithEsbuild(phone,phonePath,{loader:"tsx"})).code.length>150);
});

test("settings navigation restores originating channel configuration and keeps modal actions in fixed footer",()=>{
  const source=read("src/features/whatsapp-channels/presentation/WhatsAppAttendanceSettings.tsx");
  assert.match(source,/sectionTrail/);
  assert.match(source,/backToPrevious/);
  assert.match(source,/onSectionChange=\{next=>\{if\(isSection\(next\)\)openSection\(next\);\}\}/);
  assert.match(source,/footer=\{/);
  assert.match(source,/createConnectionRequest=\{createRequest\}/);
  assert.match(source,/footerTarget=\{footerTarget\}/);
});


test("mobile viewport height is scoped to the CRM shell, not floating WhatsApp/PABX",()=>{
  const layout=read("src/features/admin-shell/presentation/AdminLayout.tsx");
  const css=read("src/styles/index.css");
  const pbx=read("src/features/telephony/presentation/UnionPbxFloatingPhone.tsx");
  const whatsapp=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  assert.match(layout,/data-admin-shell="true"/);
  assert.match(css,/\.admin-crm\[data-admin-shell="true"\],\s*\.admin-crm\[data-admin-shell="true"\] > main \{\s*height: 100dvh !important;/);
  assert.doesNotMatch(css,/\.admin-crm:not\(\[data-admin-dialog-content="true"\]\)/);
  for(const floating of [pbx,whatsapp]){
    assert.match(floating,/data-admin-floating-panel="true"/);
    assert.match(floating,/max-h-\[calc\(100dvh-1\.5rem\)\]/);
  }
  assert.match(whatsapp,/expanded\?"h-\[min\(555px,calc\(100dvh-2rem\)\)\]/);
});

test("Mini-PABX e mini-Atendimentos usam a mesma borda de destaque da toolbar fixa",()=>{
  const pbx=read("src/features/telephony/presentation/UnionPbxFloatingPhone.tsx");
  const whatsapp=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  const css=read("src/styles/index.css");
  for(const floating of [pbx,whatsapp]){
    assert.match(floating,/data-admin-floating-panel="true"/);
    assert.match(floating,/rounded-2xl border border-border bg-card/);
  }
  assert.match(css,/\.admin-crm\[data-admin-floating-panel="true"\],\s*\.admin-crm \.admin-back-to-top-button \{/);
  assert.match(css,/border-color: var\(--primary\) !important/);
  assert.match(css,/\.dark \.admin-crm\[data-admin-floating-panel="true"\]/);
  assert.match(css,/border-color: var\(--primary-light\) !important/);
  assert.match(css,/\[data-admin-sticky-toolbar="true"\]/);
});

test("Mini-PABX e mini-Atendimentos sobem automaticamente acima de toolbars visiveis",()=>{
  const pbx=read("src/features/telephony/presentation/UnionPbxFloatingPhone.tsx");
  const wa=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  const hook=read("src/shared/ui/admin/useFloatingToolbarClearance.ts");
  const toolbar=read("src/shared/ui/admin/AdminLayout.tsx");
  assert.match(toolbar,/data-admin-sticky-toolbar="true"/);
  assert.match(hook,/measureFloatingToolbarClearance/);
  assert.match(hook,/\[data-admin-sticky-toolbar="true"\]/);
  assert.match(hook,/getBoundingClientRect\(\)/);
  assert.match(hook,/style\.position !== "sticky" && style\.position !== "fixed"/);
  assert.match(hook,/document\.querySelectorAll<HTMLElement>\(TOOLBAR_SELECTOR\)/);
  assert.match(hook,/window\.addEventListener\("scroll", schedule, true\)/);
  assert.match(hook,/new MutationObserver\(/);
  assert.match(hook,/new ResizeObserver\(/);
  assert.match(hook,/Math\.ceil\(viewportHeight - box\.top \+ TOOLBAR_GAP\)/);
  for(const panel of [pbx,wa]){
    assert.match(panel,/useFloatingToolbarClearance\(nodeRef,position,expanded\)/);
    assert.match(panel,/Math\.max\(.*toolbarClearance\)/);
    assert.match(panel,/style\.maxHeight=/);
    assert.match(panel,/\},\[toolbarClearance\]\)/);
    assert.match(panel,/bottom:/);
  }
  // O modo sem toolbar mantém a posição original e os movimentos manuais.
  assert.match(pbx,/Math\.max\(DEFAULT_MARGIN,toolbarClearance\)/);
  assert.match(wa,/toolbarClearance>0/);
  assert.match(wa,/safe-area-inset-bottom/);
});

test("default floating homes share actual dimensions and wrap without overlap",async()=>{
 const path="src/shared/ui/admin/floating-home-layout.ts";
 const {code}=await transformWithEsbuild(read(path),path,{loader:"ts"});
 const {layoutFloatingHomes:layout}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
 const pbx={id:"pbx",width:370,height:64,expanded:false,clearance:0};
 const wa={id:"attendance",width:320,height:64,expanded:false,clearance:0};
 let result=layout([pbx,wa],1000,700);
 assert.equal(result.attendance.right,result.pbx.right+370+12);
 assert.equal(result.attendance.bottom,result.pbx.bottom);
 result=layout([pbx,wa],700,700);
 assert.equal(result.attendance.bottom,result.pbx.bottom+64+12);
 result=layout([{...pbx,width:350,height:600,expanded:true},{...wa,width:350,height:555,expanded:true,clearance:100}],390,700);
 assert.ok(result.attendance.bottom>=result.pbx.bottom+result.pbx.maxHeight+12);
 assert.ok(result.attendance.bottom+result.attendance.maxHeight<=680);
 result=layout([{...pbx,width:350,height:600,expanded:true},{...wa,width:350,height:64}],390,700);
 assert.ok(result.attendance.maxHeight>=64);
 assert.ok(result.attendance.bottom+64<=680);
 assert.deepEqual(layout([pbx],700,700),{});
 for(const [file,id] of [["src/features/telephony/presentation/UnionPbxFloatingPhone.tsx","pbx"],["src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx","attendance"]]){
  const s=read(file);
  const atHome = id === "pbx" ? "compactViewport||!position" : "!position&&!hidden";
  assert.ok(s.includes('useFloatingHomeLayout("'+id+'",nodeRef,'+atHome+',expanded,toolbarClearance)'));
  if(id === "pbx"){
   assert.ok(s.includes('window.matchMedia("(max-width: 639px)")'));
   assert.ok(s.includes('const style:CSSProperties=!compactViewport&&position?'));
   assert.ok(s.includes('home?.bottom ?? 0'));
  }
  assert.ok(s.includes("style.right=home.right;style.bottom=home.bottom;style.maxHeight=home.maxHeight"));
 }
});

test("mini-PABX recolhe e volta ao canto inferior ao terminar uma chamada",()=>{
 const source=read("src/features/telephony/presentation/UnionPbxFloatingPhone.tsx");
 const effect=source.slice(source.indexOf("  useLayoutEffect(()=>{"),source.indexOf("  // The floating panel"));
 assert.match(effect,/if\(callState==="idle"&&lastCallState.current!=="idle"\)\{[\s\S]*?drag\.current=null;[\s\S]*?dockRef\.current=null;[\s\S]*?setPosition\(null\);[\s\S]*?setExpanded\(false\);/);
 assert.ok(source.includes('callResult||"Conectado"'));
 assert.ok(source.includes('useFloatingHomeLayout("pbx",nodeRef,compactViewport||!position,expanded,toolbarClearance)'));
 assert.ok(source.includes('bottom:Math.max(DEFAULT_MARGIN,toolbarClearance)'));
});


test("managed phone restores only the current CRM login intent and coordinates tabs",()=>{
  const page=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
  assert.match(page,/sessionStorage\.setItem\(key, "1"\)/);
  assert.match(page,/session_id/);
  assert.match(page,/navigator\.locks\.request/);
  assert.match(page,/writePbxIntent\(intentKey, false\)/);
  assert.match(page,/connectManaged\(extension, true\)/);
  assert.match(page,/beforeunload/);
  assert.match(page,/acquireManagedPbxCredentials/);
});

test("incoming SIP session reconciles terminal state and prevents answering twice",()=>{
 const page=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
 assert.match(page,/session\.isEnded\(\)\|\|!session\.isInProgress\(\)/);
 assert.match(page,/answerPendingRef\.current===session/);
 assert.match(page,/sessionWatchRef\.current=setInterval\(reconcile,500\)/);
 assert.match(page,/clearSessionWatch\(\);finishSessionRef\.current=null/);
 assert.match(page,/if\(session\.isEnded\(\)\)finish\(false\)/);
 assert.match(page,/sessionRef\.current = session;[\s\S]*?setNotice\(""\)/);
 assert.match(page,/disabled=\{outputPending\|\|answerPending\|\|registration!=="registered"\}/);
});


test("transport reconnect does not manufacture a call termination",()=>{
 const page=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
 const disconnect=page.slice(page.indexOf('ua.on("disconnected"'),page.indexOf('ua.on("newRTCSession"'));
 assert.doesNotMatch(disconnect,/\.terminate\(|finishSessionRef\.current\?\.|setCallState\(/);
 assert.match(disconnect,/if \(!sessionRef\.current\) \{[\s\S]*?ringbackRef\.current\?\.dispose\(\)/);
 assert.match(page,/no_answer_timeout: 310/);
 assert.match(page,/if\(!isCurrent\(\)\|\|sessionRef\.current!==session\)return;if\(session\.isEnded\(\)\)finish\(false\)/);
});

test("mini-PABX fits the actual remaining height and preserves access to caller details",async()=>{
 const phonePath="src/features/telephony/presentation/UnionPbxFloatingPhone.tsx";
 const toolPath="src/features/telephony/presentation/UnionPbxToolPage.tsx";
 const phone=read(phonePath),tool=read(toolPath),css=read("src/styles/index.css");
 assert.match(phone,/const availableHeight=home\?\.maxHeight \?\? \(viewportHeight-Math\.max\(DEFAULT_MARGIN,toolbarClearance\)-MARGIN\)/);
 assert.match(phone,/const compactLayout=compactViewport\|\|availableHeight<700/);
 assert.match(phone,/const shortLayout=availableHeight<490/);
 assert.match(phone,/data-pbx-compact=\{compactLayout\?"true":"false"\}/);
 assert.match(phone,/data-pbx-short=\{shortLayout\?"true":"false"\}/);
 assert.doesNotMatch(phone,/scrollbarGutter:"stable"/);
 assert.match(tool,/data-pbx-keypad/);
 assert.match(tool,/data-pbx-details-link[^>]*onClick=\{onOpen\}/);
 assert.match(tool,/data-pbx-contact-details/);
 assert.match(css,/\[data-pbx-floating="true"\]\[data-pbx-compact="true"\] \[data-pbx-keypad\] > button \{\s*height: 44px/);
 assert.match(css,/\[data-pbx-floating="true"\]\[data-pbx-short="true"\] \[data-pbx-keypad\] > button \{\s*height: 36px/);
 assert.match(css,/\[data-pbx-floating="true"\]\[data-pbx-compact="true"\] \[data-pbx-details-link\] \{\s*display: flex/);
 for(const [source,path] of [[phone,phonePath],[tool,toolPath]])assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code.length>150);
});


test("global CRM header connects the persistent phone without ending an active call",async()=>{
 const headerPath="src/features/admin-shell/presentation/AdminHeader.tsx";
 const phonePath="src/features/telephony/presentation/UnionPbxToolPage.tsx";
 const header=read(headerPath),phone=read(phonePath),app=read("src/app/Admin.tsx");
 for(const id of ["pbx-connection-desktop","pbx-connection-mobile"]){
  assert.ok(header.includes('id="'+id+'"'));
  assert.ok(phone.includes('"'+id+'"'));
 }
 assert.match(phone,/headerAnchors\.map\(anchor=>createPortal/);
 assert.match(phone,/onClick=\{connectFromHeader\}/);
 const action=phone.slice(phone.indexOf("const connectFromHeader="),phone.indexOf("const prepareRingback ="));
 assert.match(action,/if\(sessionRef\.current\|\|callState!=="idle"\)\{onOpen\(\);return;\}/);
 assert.match(action,/connectDirectly\(\)/);
 assert.equal((app.match(/<UnionPbxToolPage\b/g)||[]).length,1);
 assert.match(app,/canAccessPbxTool && user\?\.id && activeOrganizationId/);
 for(const [source,path] of [[header,headerPath],[phone,phonePath]])await transformWithEsbuild(source,path,{loader:"tsx"});
});


test("mini-PABX missed-call badge uses grouped tenant-scoped incoming history and authorized callbacks",async()=>{
 const base="src/features/telephony/presentation/";
 const history=read(base+"PbxMiniMissedCalls.tsx"),floating=read(base+"UnionPbxFloatingPhone.tsx"),phone=read(base+"UnionPbxToolPage.tsx");
 assert.match(history,/rpc\("pbx_mini_missed_groups",/);
 assert.match(history,/p_org:activeOrganizationId!,p_from:from,p_to:to,p_page:page/);
 assert.match(history,/row\.attempts>1/);
 const sql=read("supabase/migrations-archive/20261204184536_pbx_mini_missed_groups.sql");
 assert.match(sql,/security invoker/i);
 assert.match(sql,/c\.organization_id=p_org and c\.direction='inbound'/);
 assert.match(sql,/c\.call_outcome in \('unanswered','queue_unanswered'\)/);
 assert.match(sql,/group by coalesce\(number_key,'unknown:'\|\|id::text\)/);
 assert.match(sql,/count\(\*\) from grouped/);
 assert.match(sql,/from grouped\s+order by started_at desc,group_key offset/);
 assert.match(history,/organization_id=eq\./);
 assert.match(history,/removeChannel\(channel\)/);
 assert.match(history,/usePbxSavedContactCards/);
 assert.match(floating,/missed\.count>99\?"99\+":missed\.count/);
 assert.match(floating,/disabled=\{callState!=="idle"&&!queueDeferred\}/);
 assert.match(floating,/setMissedOpen\(false\);\s*setExpanded\(true\)/);
 const callback=phone.slice(phone.indexOf("const returnMissedCall ="),phone.indexOf("const callExternal ="));
  for(const guard of ["normalizeNationalDestination(number)","isOwnPbxLine(number,ownLineNumbers)","registration!==\"registered\"","!outboundAvailable()","!canUseExternal","!canMakeExternalCalls","!uaRef.current?.isRegistered?.()","outputPendingRef.current","uaOrganizationRef.current!==activeOrganizationId","originateExternal(destination,number)"])assert.ok(callback.includes(guard),guard);
  assert.match(phone,/const outboundAvailable = \(\) => \(!sessionRef\.current&&callState==="idle"\)\|\|Boolean\(deferredOffer\(\)\)/);
 assert.match(phone,/onReturnMissed=\{returnMissedCall\}/);
 for(const name of ["PbxMiniMissedCalls.tsx","UnionPbxFloatingPhone.tsx","UnionPbxToolPage.tsx"])await transformWithEsbuild(read(base+name),base+name,{loader:"tsx"});
});

test("mini-PABX missed calls keep dialer height and append results on internal scroll",()=>{
 const history=read("src/features/telephony/presentation/PbxMiniMissedCalls.tsx");
 const phone=read("src/features/telephony/presentation/UnionPbxFloatingPhone.tsx");
 assert.match(phone,/dialerHeightRef\.current=node\.clientHeight/);
 assert.match(phone,/height:missedHeight/);
 assert.match(phone,/missedOpen\?"min-h-0 overflow-hidden/);
 assert.match(history,/useInfiniteQuery\(/);
 assert.match(history,/initialPageParam:1/);
 assert.match(history,/getNextPageParam:/);
 assert.match(history,/fetchNextPage\(\{cancelRefetch:false\}\)/);
 assert.match(history,/remaining<120&&history\.hasMore&&!history\.fetching&&!history\.moreError/);
 assert.match(history,/onScroll=\{checkScroll\}/);
 assert.match(history,/aria-label="Carregando mais chamadas"/);
 assert.match(history,/bg-gradient-to-t from-card via-card\/60 to-transparent/);
 assert.doesNotMatch(history,/Página anterior|Próxima página/);
 assert.match(history,/shrink-0 text-xs text-muted-foreground/);
});

test("conectar ramal usa a borda neutra compartilhada e pulsa somente desconectado",()=>{
 const button=read("src/features/telephony/presentation/PbxConnectionButton.tsx");
 assert.match(button,/offline: "border-\[var\(--admin-button-border\)\] bg-card text-muted-foreground/);
 assert.match(button,/error: "border-\[var\(--admin-button-border\)\]/);
 assert.match(button,/status!=="registered"&&<span className="absolute inset-0 rounded-full bg-red-500\/70 motion-safe:animate-ping"/);
 assert.match(button,/rounded-lg border px-2.5/);
});

test("navegação entre módulos não reinicia a consulta do ramal nem a assinatura de um telefone registrado",()=>{
 const page=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
 const lookup=page.slice(page.indexOf("setCheckingManaged(true)"),page.indexOf("setCheckingManaged(true)")+1800);
 assert.match(lookup,/\}, \[activeOrganizationId,Boolean\(pendingDialRequest\),directoryRevision\]\);/);
 assert.doesNotMatch(lookup.slice(0,lookup.indexOf("}, [activeOrganizationId,Boolean(pendingDialRequest),directoryRevision]);")+75),/\[activeOrganizationId,isPageOpen,Boolean/);
 assert.match(page,/const watchPbxDirectory=isPageOpen\|\|registration==="registered"/);
 assert.match(page,/\}, \[activeOrganizationId, watchPbxDirectory\]\);/);
 assert.match(page,/ua.on\("registered",[\s\S]*?setRegistration\("registered"\)/);
 assert.match(page,/ua.on\("disconnected",[\s\S]*?setRegistration\("connecting"\)/);
});
