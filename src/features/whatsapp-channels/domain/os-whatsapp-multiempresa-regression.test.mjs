import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const order = read("src/features/orders/presentation/OrderDetailsPage.tsx");
const modal = read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
const edge = read("supabase/functions/union-whatsapp-inbox/index.ts");
const adapter = read("src/features/orders/presentation/OrderWhatsAppConversationDialog.tsx");
const join = edge.slice(edge.indexOf('if(action==="os_join" || action==="contact_join")'), edge.indexOf('if(action==="start")'));

test("WhatsApp da OS disponível em todas as empresas com acesso autorizado", () => {
  for (const content of [order, modal, edge, adapter]) {
    assert.doesNotMatch(content, /TESTE_WHATSAPP_OS_ORGANIZATION_ID|TESTE_ORGANIZATION|5bcd7ec7-38f0-4dda-a84c-10429bd46b23|Recurso disponível somente na empresa Teste/);
  }
  assert.match(order, /const canUseWhatsAppModal = !monitorView && Boolean\(detail\?\.organization_id\) && hasPermission\("whatsapp.inbox.view"\)/);
  assert.match(order, /if \(!canUseWhatsAppModal \|\| !detail\)/);
  assert.match(order, /onWhatsApp=\{!monitorView && \(canUseWhatsAppModal \|\| canOpenExternalWhatsApp\)/);
  assert.match(order, /const canOpenExternalWhatsApp = hasPermission\("sac_digital.messages.send"\)/);
  assert.match(modal, /organizationId !== activeOrganizationId \|\| !canViewInbox/);
  assert.match(modal, /operateUnionWhatsAppInbox\([\s\S]*?"os_join"/);
  assert.match(join, /if\(!canRead \|\| !permissions\.has\("orders.details.view"\)\)/);
});

test("A rota de abertura continua isolando OS, cliente, canal e operador por empresa", () => {
  assert.ok(join.startsWith('if(action==="os_join" || action==="contact_join")'));
  assert.match(edge, /if\(whatsappModule\?\.is_enabled!==true\)/);
  assert.match(edge, /const canRead=permissions\.has\("whatsapp.inbox.view"\) && Boolean\(staffRole\)/);
  assert.match(join, /\.eq\("organization_id",org\)\.eq\("id",orderId\)/);
  assert.match(join, /\.eq\("organization_id",org\)[\s\S]*?\.eq\("id",order.customer_id\)/);
  assert.match(join, /\.eq\("organization_id",org\)[\s\S]*?\.eq\("provider","wuzapi"\)/);
  assert.match(join, /\.eq\("organization_id",org\)\.eq\("channel_id",channel.id\)\.eq\("account_phone",channel.phone\)/);
  assert.match(join, /allowed\("collaborate"\)/);
  assert.match(join, /\.eq\("organization_id",org\)\.eq\("conversation_id",thread.id\)/);
});

test("Cadastros e Clientes abrem o mesmo modal de Atendimentos da OS", () => {
  const registration=read("src/features/registrations/presentation/RegistrationDetails.tsx");
  const contacts=read("src/features/registrations/presentation/RegistrationContactsPage.tsx");
  const customer=read("src/features/customers/presentation/CustomerDetailsPage.tsx");
  const action=read("src/features/whatsapp-channels/presentation/WhatsAppContactAction.tsx");
  for (const page of [registration,contacts,customer]) {
    assert.match(page, /<WhatsAppContactAction/);
    assert.doesNotMatch(page, /<CompanyWhatsAppAction/);
  }
  assert.match(registration, /entityId=\{selected\.id\}/);
  assert.match(contacts, /entityContactId=\{contact\.id\}/);
  assert.match(customer, /customerId=\{detail\?\.id\}/);
  assert.match(action, /useWhatsAppConversationModal/);
  assert.match(modal, /source\.kind==="order" \? "os_join" : "contact_join"/);
  assert.match(join, /\.from\("entities"\)/);
  assert.match(join, /\.from\("entity_contacts"\)/);
  assert.match(join, /\.eq\("organization_id",org\)\.eq\("entity_id",entityId\)/);
  assert.match(join, /\.from\("customers"\)/);
  assert.match(join, /allowed\("collaborate"\)/);
});

test("Modal da OS seleciona conversa vinculada sem esperar configuracoes secundarias", () => {
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const selection=inbox.slice(inbox.indexOf("// Navegação contextual do Dashboard"),
    inbox.indexOf("const checkChannel ="));
  assert.match(selection, /if\(embedded\)\{[\s\S]*?initialConversationId[\s\S]*?setSelectedId\(current=>current===initialConversationId\?current:initialConversationId\)/);
  assert.doesNotMatch(selection, /if\(embedded \|\| channelReady/);
  assert.match(inbox, /if\(embedded\)setReadyAccount\(identity\)/);
  assert.match(inbox, /if\(!embedded && !cancelled && organizationRef\.current===activeOrganizationId/);
});

test("WhatsApp da OS antecipa codigo sem antecipar consultas e revela a conversa progressivamente", () => {
  const order=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(modal, /export function preloadEmbeddedWhatsAppConversation\(\)/);
  assert.match(modal, /inboxModulePromise = loadInboxModule\(\)/);
  assert.match(modal, /void preloadEmbeddedWhatsAppConversation\(\)\.catch\(\(\) => undefined\)/);
  assert.match(order, /if \(!visible \|\| !detail\?\.id \|\| !canUseWhatsAppModal\) return/);
  assert.match(order, /connection\?\.saveData/);
  assert.match(order, /window\.requestIdleCallback/);
  assert.match(order, /preloadEmbeddedWhatsAppConversation\(\)/);
  // A conversa continua protegida pelo os_join; nao prefetch de mensagens/contatos.
  assert.match(modal, /"order_recipients"/);
  assert.match(modal, /"os_join"/);
  assert.match(inbox, /if\(selected\?\.id===initialConversationId && !conversationOpening\)/);
  assert.match(inbox, /!conversationOpening && \(!embedded \|\| embeddedFullControls/);
  assert.match(inbox, /conversationOpening \? <div role="status"/);
  assert.match(inbox, /messagesResolvedId!==selectedId && !conversationOpeningError/);
});

test("Atalhos da OS e Cadastros mostram o histórico sem reabrir protocolo encerrado", () => {
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const crm=read("src/features/whatsapp-channels/presentation/UnionWhatsAppCrmMenu.tsx");
  assert.match(modal, /onEmbeddedReady=\{setEmbeddedReady\}/);
  assert.match(modal, /Carregando atendimento\.\.\./);
  assert.match(inbox, /const canStartFinished = Boolean\(selected && !conversationOpening && !conversationOpeningError && !protocolFilter && canSend/);
  assert.match(inbox, /selected.status==="finished" && selected.contact_phone && \(canAction\("start"\)/);
  assert.match(inbox, /\(embedded \|\| canAction\("reopen"\)\)/);
  assert.doesNotMatch(inbox, /startNewProtocol|draftingFinished/);
  assert.match(inbox, /embedded && selected\.status==="finished" \? " · Histórico completo"/);
  assert.match(inbox, /setProtocolFilter\(null\)/);
  assert.match(inbox, /embedded \? Promise\.resolve\(\) : refresh\(true\)/);
  assert.match(crm, /LoaderCircle size=\{17\} className="shrink-0 animate-spin text-primary"/);
  assert.match(crm, /Consultando dados do cliente\.\.\./);
  assert.doesNotMatch(crm, /animate-pulse space-y-2|aria-label="Consultando dados do CRM"/);
});

test("WhatsApp e Nova OS usam modais moviveis sem duplicar fundo escuro", () => {
  const dialog=read("src/shared/ui/admin/AdminLayout.tsx");
  const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  const tab=read("src/features/orders/presentation/TabOrders.tsx");
  const actions=read("src/features/orders/presentation/OrderFormActions.tsx");
  assert.match(dialog, /draggable = false/);
  assert.match(dialog, /showOverlay = true/);
  assert.match(dialog, /ref=\{dragHeaderRef\}/);
  assert.match(dialog, /data-admin-dialog-drag-handle=\{draggable \? "true" : undefined\}/);
  assert.match(dialog, /showOverlay=\{floatingDesktop \? false : showOverlay\}/);
  assert.match(modal, /hideHeader=\{compactWindow && conversationVisible && !signatureLink\}/);
  assert.match(modal, /Nova OS/);
  assert.match(modal, /<EmbeddedNewOrder/);
  assert.match(modal, /initialCustomerId=\{newOrder\.customerId\}/);
  assert.match(modal, /organizationIdOverride=\{organizationId\}/);
  assert.match(editor, /if \(embeddedDialog\) return <AdminDialog/);
  assert.match(editor, /draggable floating modal showOverlay=\{false\}/);
  assert.match(editor, /editorBody/);
  assert.match(actions, /inDialog= false|inDialog = false/);
  assert.match(tab, /embeddedDialog=\{embeddedCreate\}/);
  assert.match(tab, /onEmbeddedCreated\?\.\(savedOrderId\)/);
});

test("Nova OS reaproveita cliente confirmado sem criar vinculos por telefone ambiguo", () => {
  const order=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const tab=read("src/features/orders/presentation/TabOrders.tsx");
  assert.match(order, /customerId: detail\.customer_id \|\| undefined/);
  assert.match(modal, /source\.customerId \|\| null/);
  assert.match(modal, /"customer_match"/);
  assert.match(modal, /!found\.ambiguous \? found\.matched_customer_id \|\| found\.customer\?\.id \|\| null : null/);
  assert.match(tab, /getOrderCustomerById\(/);
  assert.match(tab, /selectCustomer\(data\)/);
});

test("Modais moviveis respeitam CSS global; Nova OS rola sem toolbar duplicada", () => {
  const css=read("src/styles/index.css");
  const dialog=read("src/shared/ui/admin/AdminLayout.tsx");
  const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  const actions=read("src/features/orders/presentation/OrderFormActions.tsx");
  // Regression: drag must use native document mouse events and absolute
  // positioning with inline !important, not React state or Tailwind variables.
  assert.match(css, /top: calc\(50dvh \+ 2rem/);
  assert.match(dialog, /header\.addEventListener\("mousedown", onMouseDown, true\)/);
  assert.match(dialog, /document\.addEventListener\("mousemove", onMove, true\)/);
  assert.match(dialog, /document\.addEventListener\("mouseup", stopDrag, true\)/);
  assert.match(dialog, /node\.style\.setProperty\("left",/);
  assert.match(dialog, /node\.style\.setProperty\("top",/);
  assert.match(dialog, /node\.style\.setProperty\("translate", "none", "important"\)/);
  assert.match(dialog, /node\.style\.setProperty\("transform", "none", "important"\)/);
  assert.match(dialog, /position\(bounds\.left, bounds\.top\)/);
  assert.match(dialog, /clampAdminDialogPosition\(\{ left, top, width: bounds\.width, height: bounds\.height/);
  assert.doesNotMatch(dialog, /visibleWidth|visibleHeight/);
  assert.match(dialog, /header\.addEventListener\("dblclick", center\)/);
  assert.doesNotMatch(dialog, /setPointerCapture|setDragPosition|data-admin-dialog-positioned/);
  assert.match(dialog, /footerClassName/);
  assert.match(editor, /modal showOverlay=\{false\}/);
  assert.match(editor, /!overflow-y-auto !overscroll-contain !p-0/);
  assert.match(editor, /footerClassName="!border-t !border-border/);
  assert.match(dialog, /<GripHorizontal size=\{17\}/);
  assert.match(actions, /if \(inDialog\) return <div/);
  assert.match(actions, /return <AdminStickyToolbar className="!justify-between gap-2 sm:gap-3">/);
  assert.doesNotMatch(actions, /style=\{inDialog \?/);
});

test("Em atendimento prioriza a conversa com a mensagem mais recente inclusive no realtime", () => {
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(repository,/options.filter==="forwarded"\?"forwarded_at":"last_message_at"/);
  assert.match(repository,/\.order\(sort,\{ascending:options.filter==="waiting" && !options.sortByRecent,nullsFirst:false\}\)/);
  assert.match(inbox,/const latestMessageFirst=/);
  assert.match(inbox,/setConversations\(current=>\{[\s\S]*?const merged=unique\(append\?\[\.\.\.current,\.\.\.enriched\]:enriched\);[\s\S]*?return options.filter==="in_att"\?merged.sort\(latestMessageFirst\):merged;/);
  assert.match(inbox,/payload.eventType==="INSERT"/);
  assert.match(inbox,/row.direction==="incoming"/);
  assert.match(inbox,/last_message_at:sentAt/);
  assert.match(inbox,/updated.sort\(latestMessageFirst\)/);
  assert.match(inbox,/const visibleBeforeFinish=filter==="in_att"/);
  assert.match(inbox,/schedule\(threadId,true\)/);
});

test("O menu de documentos permanece no ^ e o atalho duplicado sai do compositor geral e do modal", () => {
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  assert.match(modal,/<EmbeddedWhatsAppConversation/);
  assert.match(inbox,/aria-label="Mais opções da conversa"/);
  assert.match(inbox,/Enviar documento da OS/);
  assert.match(inbox,/aria-label="Anexar imagem, áudio, vídeo ou arquivo"/);
  assert.doesNotMatch(inbox,/documentInputRef|aria-label=\{onPrepareOrderDocument\?/);
});

test("Mini-Atendimentos persiste fora das rotas e reutiliza o canal do CRM",()=>{
  const admin=read("src/app/Admin.tsx");
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const floating=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(admin,/<UnionWhatsAppActivityProvider/);
  assert.match(admin,/enabled=\{canAccessWhatsAppTool\}/);
  assert.match(admin,/isPageOpen=\{activeTab === "tools" && route.resourceId === "union-whatsapp"\}/);
  assert.match(admin,/onOpenFull=\{\(\) => navigateAdmin\("tools", "union-whatsapp"\)\}/);
  assert.match(provider,/supabase.channel\("union-whatsapp-activity:"/);
  assert.equal((provider.match(/\.subscribe\(status=>/g)||[]).length,1);
  assert.match(provider,/listenersRef\.current\.forEach\(listener=>listener\(event\)\)/);
  assert.match(inbox,/stopShared=sharedActivity.subscribe/);
  assert.match(inbox,/if\(realtime\)void supabase.removeChannel\(realtime\)/);
  assert.match(inbox,/if\(sharedActivity && !embedded && !sharedActivity.isPageOpen\)return/);
  assert.match(floating,/data-whatsapp-floating="true"/);
  assert.match(floating,/data-whatsapp-expanded=\{expanded\?"true":"false"\}/);
  assert.match(floating,/snapToEdge/);
  assert.match(floating,/Restaurar posição do mini-Atendimentos/);
  assert.match(floating,/onSelect\(item.id\)/);
  assert.match(provider,/<ConversationModal/);
});

test("Alertas WhatsApp são limitados por empresa, operador e atividade recente",()=>{
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  assert.match(provider,/row.organization_id===organizationId&&row.channel_id===channelId/);
  assert.match(provider,/row.account_phone===channelPhone/);
  assert.match(provider,/row.direction==="incoming"/);
  assert.match(provider,/notifiedRef.current.has\(incoming.messageId\)/);
  assert.match(provider,/row.status==="waiting"\|\|row.assigned_to===userId/);
  assert.match(provider,/pageOpenRef.current\|\|expandedRef.current\|\|conversationOpenRef.current\|\|[\s\S]*?document.visibilityState!=="visible"/);
  assert.match(provider,/setTimeout\(\(\)=>setAlert/);
  assert.match(provider,/document.visibilityState!=="visible"/);
});

test("Mini-Atendimentos consulta prévias pequenas sem polling intenso nem mídia",()=>{
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(repo,/pageSize\?:number/);
  assert.match(repo,/Math\.min\(INBOX_PAGE_SIZE,Math.max\(1,Math.floor\(options.pageSize\)\)\)/);
  assert.match(provider,/page:0,pageSize:8/);
  assert.match(provider,/now-lastCountsRef.current<8_000/);
  assert.match(provider,/lastCountsRef.current>120_000/);
  assert.match(provider,/setTimeout\(\(\)=>\{[\s\S]*?\},1_200\)/);
  assert.match(provider,/void supabase.removeChannel\(realtime\)/);
  assert.doesNotMatch(provider,/setInterval\(/);
  assert.doesNotMatch(provider,/listUnionWhatsAppMessages|media_view/);
  // Nenhum prefetch independente no provider: o próprio avatar observa a visibilidade.
  assert.doesNotMatch(provider,/fetchSharedAvatar|avatarRequestsRef|avatarCheckedAtRef/);
  assert.match(provider,/<UnionWhatsAppFloatingPanel/);
});


test("Mensagem recebida salva contato individual automaticamente, sem importar grupo nem sobrescrever nome salvo",()=>{
  const webhook=read("supabase/functions/union-whatsapp-webhook/index.ts");
  assert.match(webhook,/unsupported_chat/);
  assert.match(webhook,/if \(inserted\) \{/);
  assert.match(webhook,/if \(!isFromMe\) \{/);
  assert.match(webhook,/union_whatsapp_contacts/);
  assert.match(webhook,/const contactJid=savedContact\?\.chat_jid \|\| phoneJid \|\| chatJid/);
  assert.match(webhook,/ignoreDuplicates:true/);
  assert.match(webhook,/if\(phone && !known.contact_phone\)/);
  assert.doesNotMatch(webhook,/patch\.display_name=name/);
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  assert.doesNotMatch(edge,/display_name\.not\.is\.null,device_name\.not\.is\.null,wuzapi_verified_saved\.eq\.true/);
});

test("Grupos WuzAPI ficam separados da agenda e não carregam os JIDs dos participantes",()=>{
  const bridge=read("services/union-wuzapi-bridge/server.mjs");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const manager=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupsManager.tsx");
  assert.match(bridge,/wuzapi\("\/group\/list",session\.token\)/);
  assert.match(bridge,/action==="groups_list"/);
  assert.match(bridge,/participants_count:/);
  assert.doesNotMatch(bridge.slice(bridge.indexOf('if(action==="groups_list")'),bridge.indexOf('if(action==="contacts_export")')),/participants:group\.Participants/);
  assert.match(edge,/contacts_groups:"manage_groups"/);
  assert.match(edge,/if\(action==="contacts_groups"\)/);
  assert.match(edge,/group[s]?\.length/);
  assert.doesNotMatch(contacts,/aria-pressed=\{tab==="groups"\}/);
  assert.doesNotMatch(contacts,/UnionWhatsAppGroupsManager/);
  assert.match(manager,/aria-label="Gerenciar grupo WhatsApp"/);
  assert.match(manager,/group_command:command/);
  assert.match(edge,/contacts_groups_manage:"manage_groups"/);
  assert.match(edge,/if\(!canManageGroups\)return json/);
  assert.doesNotMatch(contacts,/canManageGroups/);
});

test("Grupos são conversas do Atendimento: mesma disposição, painel de dados separado e composer fixo",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const groupInbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupsInbox.tsx");
  const groupChat=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupChat.tsx");
  const groupManager=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupsManager.tsx");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  assert.match(inbox,/groupConversationsOpen&&canAction\("manage_groups"\)&&activeOrganizationId&&activeChannelPhone/);
  assert.doesNotMatch(contacts,/onOpenGroups/);
  assert.match(inbox,/aria-label="Ações das conversas"/);
  assert.match(groupInbox,/lg:grid-cols-\[340px_minmax\(0,1fr\)\]/);
  assert.match(groupInbox,/aria-label="Buscar conversa de grupo"/);
  assert.match(groupInbox,/group=\{selected\} creating=\{false\}[\s\S]*?hideChat/);
  assert.match(groupInbox,/layout="conversation"/);
  assert.match(groupChat,/flex min-h-0 flex-1 flex-col overflow-hidden bg-card/);
  assert.match(groupChat,/shrink-0 border-t border-border bg-card/);
  assert.match(groupChat,/useLayoutEffect/);
  assert.match(groupChat,/role="separator"/);
  assert.doesNotMatch(groupChat,/group_command:"history"/);
  assert.match(groupManager,/!hideChat&&\(canManage\|\|canSend\)/);
});

test("Dados do CRM do contato são consultados somente após seleção e com permissões",()=>{
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const dialog=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  assert.match(edge,/contacts_crm_match:"view_contacts"/);
  assert.match(edge,/if\(!permissions\.has\("customers\.view"\)\)/);
  assert.match(edge,/\.eq\("account_phone",channel\.phone\)\.eq\("chat_jid",jid\)\.maybeSingle\(\)/);
  assert.match(edge,/union_whatsapp_find_customer_by_phone/);
  assert.match(edge,/matches\.length!==1/);
  assert.match(edge,/permissions\.has\("orders\.details\.view"\)/);
  assert.match(dialog,/if\(!selected\|\|creating\|\|!canReadCrm\)/);
  assert.match(dialog,/"contacts_crm_match",\{chat_jid:selected\.chat_jid\}/);
  assert.match(dialog,/aria-label="Dados do cliente vinculado no CRM"/);
});

test("Mini-Atendimentos mantém o canto inferior, a altura e a lista em cache ao trocar abas",()=>{
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const panel=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(panel,/bottom:toolbarClearance>0\?/);
  assert.match(panel,/calc\(1rem \+ env\(safe-area-inset-bottom,0px\)\)/);
  assert.match(panel,/h-\[min\(555px,calc\(100dvh-2rem\)\)\]/);
  assert.match(panel,/aria-label="Carregando conversas"/);
  assert.match(panel,/Array\.from\(\{length:6\}/);
  assert.match(panel,/waitingLabel\(minutes\)/);
  assert.match(panel,/waitingClasses\(minutes\)/);
  assert.match(panel,/border-l-emerald-500\/70 bg-emerald-500\/10/);
  assert.match(panel,/WhatsAppContactAvatar/);
  assert.match(provider,/const \[lists,setLists\]=useState<Record<Filter,MiniList>>\(emptyLists\)/);
  assert.match(provider,/const MINI_LIST_TTL=45_000/);
  assert.match(provider,/const MINI_LIST_EVENT_THROTTLE=6_000/);
  assert.match(provider,/refreshLists\(\["in_att","waiting"\]\)/);
  assert.match(provider,/page:0,pageSize:8,sortByRecent:tab==="in_att"/);
  assert.doesNotMatch(provider,/setRows\(\[\]\)/);
  assert.match(repository,/sortByRecent\?:boolean/);
  assert.match(repository,/options\.filter==="waiting" && !options\.sortByRecent/);
});

test("Mini conversa fica estável e reutiliza fotos sem consulta em cada mudança de aba",()=>{
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const panel=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  assert.match(provider,/const modalContext=useMemo\(\(\)=>conversationId && activeOrganizationId/);
  assert.match(provider,/context=\{modalContext\}/);
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  assert.match(modal,/const sourceKey = source.kind==="conversation"/);
  assert.match(modal,/phone, sourceKey, activeOrganizationId, canViewInbox/);
  assert.doesNotMatch(modal,/phone, source, activeOrganizationId, canViewInbox/);
  assert.match(provider,/hidden=\{Boolean\(conversationId\)\}/);
  assert.match(panel,/hidden\?"invisible pointer-events-none "/);
  assert.doesNotMatch(provider,/avatarRequestsRef|avatarCheckedAtRef|fetchSharedAvatar/);
  assert.doesNotMatch(panel,/avatars:Record<string,string\|null>/);
  assert.match(panel,/WhatsAppContactAvatar/);
  assert.doesNotMatch(provider,/setInterval\(/);
});

test("Filtro por operador do gestor usa paginação no banco e permissões do canal", () => {
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");

  // Apenas gestores com view_all podem consultar operadores e filtrar.
  assert.match(inbox, /canManage && supportsOperatorFilter\(filter\) && <select aria-label="Filtrar operador"/);
  assert.match(inbox, /const supportsOperatorFilter=\(value:Filter\)=>value==="in_att" \|\| value==="finished" \|\| value==="forwarded"/);
  assert.match(inbox, /"operator_filter_list"/);
  assert.match(inbox, /operator:canManage && supportsOperatorFilter\(filter\) \? operatorFilter : "all"/);
  assert.match(inbox, /\[filter,departmentFilter,operatorFilter,debouncedQuery,conversationPage,readyAccount/);
  assert.match(edge, /operator_filter_list:"view_all"/);
  assert.match(edge, /action==="operator_filter_list"/);
  // A action precisa estar nas DUAS listas iniciais do validador:
  // sem conversation_id e ações permitidas. Se só existir no handler,
  // o servidor rejeita com HTTP 400 "Operação inválida" antes de executar.
  const validation=edge.slice(edge.indexOf('if (!uuid(org) ||'),edge.indexOf('return json({success:false,error:"Operação inválida."},400);'));
  assert.equal((validation.match(/"operator_filter_list"/g)||[]).length,2);
  assert.match(edge, /item\.is_active && item\.eligible && item\.can_attend/);

  // O filtro precisa chegar ao PostgREST antes do order/range, não cortar
  // os itens da página já recebida do banco.
  const operatorFilter=repository.indexOf('query=query.eq("assigned_to",options.operator)');
  const forwardedOperatorFilter=repository.indexOf('query=query.eq("forwarded_by",options.operator)');
  const pagination=repository.indexOf('.range(page*pageSize,(page+1)*pageSize)');
  assert.ok(operatorFilter>0 && pagination>operatorFilter);
  assert.ok(forwardedOperatorFilter>0 && pagination>forwardedOperatorFilter);
  assert.match(repository, /options\.canViewAll && options\.operator && options\.operator!=="all"/);
  assert.match(repository, /options\.filter==="in_att" \|\| options\.filter==="finished"/);
  assert.match(repository, /options\.filter==="forwarded"/);
  assert.match(repository, /query=query\.eq\("forwarded_by",options\.operator\)/);
  assert.match(inbox, /setConversationPage\(0\);setOperatorFilter\(event\.target\.value\)/);
  assert.match(inbox, /scopedConversations\.filter\(item=>item\.status==="in_att" && !hasForwarding\(item\)\)/);
  assert.match(inbox, /scopedConversations\.filter\(queueOnly\)/);

  // Departamento continua combinável; troca de empresa limpa o filtro.
  assert.match(inbox, /setDepartmentFilter\("all"\);\s*setOperatorFilter\("all"\)/);
  assert.match(repository, /query=query.eq\("department_id",options.department\)/);
});

test("Mini WhatsApp mostra primeiro quem aguarda há mais tempo, sem reordenar por mensagens novas",()=>{
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const panel=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(provider,/const waitingFirst=/);
  assert.match(provider,/Date.parse\(a.queue_entered_at\|\|a.created_at\)/);
  assert.match(provider,/Date.parse\(b.queue_entered_at\|\|b.created_at\)/);
  assert.match(provider,/const sortForTab=/);
  assert.match(provider,/sortByRecent:tab==="in_att"/);
  assert.match(provider,/sort\(sortForTab\(tab\)\)/);
  assert.match(repository,/options.filter==="waiting" && !options.sortByRecent\?"queue_entered_at"/);
  assert.match(panel,/filter==="waiting"\?"Mais tempo na fila primeiro":"Mensagens recentes primeiro"/);
  assert.match(panel,/import \{ WhatsAppBrandIcon \} from "@\/shared\/ui\/icons\/WhatsAppBrandIcon"/);
  assert.match(panel,/<WhatsAppBrandIcon size=\{18\} className="text-primary"\/>/);
  assert.doesNotMatch(panel,/<MessageCircle size=/);
});


test("Notificação fica ancorada ao ícone WhatsApp, segue o drag e não sai da tela",()=>{
  const floating=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  assert.match(floating,/ref=\{whatsappIconRef\}/);
  assert.match(floating,/ref=\{alertRef\}/);
  assert.match(floating,/origin=icon.getBoundingClientRect\(\)/);
  assert.match(floating,/setAlertGeometry\(/);
  assert.match(floating,/window.addEventListener\("resize",update\)/);
  assert.match(floating,/window.addEventListener\("scroll",update,true\)/);
  assert.match(floating,/ResizeObserver\(update\)/);
  assert.match(floating,/clamp\(center-bounds.width\/2,EDGE/);
  assert.match(floating,/const side:AlertGeometry\["side"\]/);
  assert.match(floating,/data-whatsapp-anchored-alert="true"/);
  assert.match(floating,/data-whatsapp-alert-arrow=\{alertGeometry\?\.side\|\|"above"\}/);
  assert.match(floating,/onClick=\{\(\)=>onSelect\(alert.id\)\}/);
  assert.doesNotMatch(floating,/bottom-\[calc\(11\.5rem/);
});

test("Sons distintos usam o mesmo Realtime, sem áudio fictício antes dos arquivos",()=>{
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const sounds=read("src/features/whatsapp-channels/application/union-whatsapp-sounds.ts");
  assert.match(sounds,/notification:null/);
  assert.match(sounds,/conversation:null/);
  assert.match(sounds,/if\(!url \|\| !messageId/);
  assert.match(sounds,/document.visibilityState!=="visible"/);
  assert.match(sounds,/seenMessages.has\(key\)/);
  assert.match(sounds,/void audio.play\(\).catch/);
  assert.match(provider,/trackOpenConversation:\(id:string\)=>\(\)=>void/);
  assert.match(inbox,/sharedActivity.trackOpenConversation\(selectedId\)/);
  assert.match(provider,/playUnionWhatsAppSound\("notification",incoming.messageId\)/);
  assert.match(provider,/playUnionWhatsAppSound\("conversation",messageId\)/);
  assert.match(provider,/openConversationsRef.current.has\(id\)/);
  assert.equal((provider.match(/supabase.channel\(/g)||[]).length,1);
});

test("Avatar compartilhado evita spinner infinito e utiliza a mesma foto nos quatro locais",()=>{
  const visual=read("src/features/whatsapp-channels/presentation/WhatsAppInboxVisuals.tsx");
  const shared=read("src/features/whatsapp-channels/application/shared-whatsapp-avatar-cache.ts");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const mini=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  const edit=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactEditDialog.tsx");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  assert.match(shared,/identity.organizationId\+":"\+identity.accountPhone\+":"\+identity.chatJid/);
  assert.match(shared,/const MAX_CONCURRENT=3/);
  assert.match(shared,/const MAX_ENTRIES=160/);
  assert.match(shared,/const FOUND_TTL=85\*60_000/);
  assert.match(shared,/const previous=pending.get\(key\)/);
  assert.match(shared,/const stored=peekSharedAvatar\(key\)/);
  assert.match(shared,/subscribeSharedAvatar/);
  assert.match(shared,/markSharedAvatarBroken/);
  assert.match(shared,/const genders=new Map/);
  assert.match(visual,/IntersectionObserver/);
  assert.match(visual,/rootMargin:"120px 0px"/);
  assert.match(visual,/setBrokenUrl\(imageUrl\)/);
  assert.match(visual,/markSharedAvatarBroken\(key,imageUrl,identity\)/);
  assert.match(visual,/useSyncExternalStore/);
  assert.match(visual,/readyToken===imageToken/);
  assert.doesNotMatch(visual,/useEffect\(\(\)=>setImageReady\(false\)/);
  assert.match(shared,/brokenRetryAfter/);
  assert.match(shared,/fetchSharedAvatar\(identity,true\)/);
  assert.match(shared,/forceRefresh=false/);
  assert.match(shared,/if\(!entry\|\|entry.url!==url\)return/);
  assert.match(shared,/cacheEpoch\+\+/);
  assert.match(visual,/src=\{fallback\}/);
  assert.match(visual,/genderValue==="M"/);
  assert.match(visual,/genderValue==="F"/);
  assert.doesNotMatch(visual,/LoaderCircle|Carregando foto/);
  for(const view of [inbox,contacts,mini,edit])assert.match(view,/identity=\{\{/);
  assert.doesNotMatch(inbox,/fetchSharedAvatar|avatarCheckedAtRef|previewIds/);
  assert.doesNotMatch(contacts,/fetchSharedAvatar|listAvatars|avatarCheckedAtRef/);
  assert.match(edge,/select\("id,gender,document,cnpj,phone,whatsapp,email,addresses:customer_addresses/);
  assert.match(edge,/customer_type,gender,document/);
});


test("Vinculação de terceiros à OS não altera os números do cadastro e permanece isolada por empresa",()=>{
  const migration=read("supabase/migrations-archive/20261117160500_union_whatsapp_order_contacts.sql");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const crm=read("src/features/whatsapp-channels/presentation/UnionWhatsAppCrmMenu.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");

  assert.match(migration,/CREATE TABLE IF NOT EXISTS public\.union_whatsapp_order_contacts/);
  assert.match(migration,/UNIQUE\(organization_id,service_order_id,conversation_id\)/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY/);
  assert.match(migration,/REVOKE ALL ON TABLE public\.union_whatsapp_order_contacts FROM anon,authenticated/);
  assert.doesNotMatch(migration,/UPDATE (?:public\.)?customers\s+SET/i);

  const check=edge.slice(edge.indexOf('if (!uuid(org) ||'),edge.indexOf('return json({success:false,error:"Operação inválida."},400);'));
  assert.equal((check.match(/"order_recipients"/g)||[]).length,2);
  // Escolher destinatário é leitura da OS, não permissão para vincular conversas.
  assert.doesNotMatch(edge,/order_recipients:"link_orders"/);
  assert.match(edge,/if\(action==="order_recipients"\)/);
  assert.match(edge,/if\(action==="order_options" \|\| action==="order_link" \|\| action==="order_created_link"\)/);
  assert.match(edge,/digits.length===11\|\|digits.length===14/);
  assert.match(edge,/\.eq\("organization_id",org\)\.eq\(column,digits\)/);
  assert.match(edge,/\.eq\("organization_id",org\)\.ilike\("os_number",query\+"%"\)/);
  assert.match(edge,/onConflict:"organization_id,service_order_id,conversation_id"/);
  assert.match(edge,/\.eq\("conversation_id",selectedLinkedConversation\)/);
  assert.match(edge,/Este contato não está vinculado à OS/);
  assert.doesNotMatch(edge.slice(edge.indexOf('if(action==="order_options" || action==="order_link" || action==="order_created_link")'),
    edge.indexOf('// Legacy clients receive')),/\.update\(\{(?:phone|whatsapp):/);

  assert.match(repository,/"order_recipients"/);
  assert.match(inbox,/Buscar OS por número ou CPF\/CNPJ/);
  assert.match(inbox,/service_order_id:id,unlink/);
  assert.doesNotMatch(inbox,/linkedOrders\.map/);
  assert.match(inbox,/role="search"/);
  assert.match(inbox,/void searchOrders\(\)/);
  assert.doesNotMatch(inbox,/orderSearch\?350:0/);
  assert.match(inbox,/ordersSearched&&<div/);
  assert.match(modal,/Escolha com quem falar sobre esta OS/);
  const recipientLookup=edge.slice(edge.indexOf('if(action==="order_recipients")'),
    edge.indexOf('// A OS e os cadastros compartilham'));
  assert.ok(recipientLookup.includes(String.raw`replace(/\D/g,"")`),"Os telefones devem ter pontuação removida");
  assert.ok(recipientLookup.includes(String.raw`/^55[1-9]\d{9,10}$/`),"Validação precisa aceitar dígitos reais");
  assert.ok(!recipientLookup.includes(String.raw`replace(/\\D/g,"")`),"Não usar barra duplicada na normalização");
  assert.ok(modal.includes('if(recipients.length>1)set({status:"choosing",recipients})'),
    "Selecionar destinatário apenas quando houver mais de um número");
  assert.ok(modal.includes('else if(recipients.length===1)void chooseOrderRecipient(recipients[0])'),
    "Um único número deve abrir automaticamente, sem tela de escolha");
  assert.match(recipientLookup,/const seen=new Set<string>\(\)/,
    "A lista de destinatários precisa remover números repetidos");
  assert.match(modal,/WhatsAppContactAvatar/);
  assert.match(modal,/recipient\.kind==="linked" \? "Vinculado" : recipient\.entity_contact_id \? "Contato adicional" : "Cadastro"/);
  assert.match(inbox,/Trocar número/);
  assert.match(modal,/order_recipients/);
  assert.match(modal,/linked_conversation_id:recipient\.conversation_id/);
  assert.match(modal,/registered_phone_field:recipient\.field/);
  assert.match(crm,/Vinculado por OS/);
  assert.match(crm,/Este número pertence a um contato vinculado à OS/);
});


test("Detalhes do contato mostram mídias, documentos e links sob demanda com autorização de conversa",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const info=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactDetails.tsx");
  assert.match(inbox,/setContactDetailsOpen\(true\)/);
  assert.match(inbox,/UnionWhatsAppContactDetails/);
  assert.match(info,/Mídias, documentos e links/);
  assert.match(info,/listUnionWhatsAppSharedItems/);
  assert.match(info,/media_view/);
  assert.match(info,/Mostrar mais/);
  assert.match(info,/role="tablist"/);
  assert.match(info,/WhatsAppContactAvatar/);
  assert.match(repo,/\.eq\("organization_id",organizationId\)/);
  assert.match(repo,/\.eq\("channel_id",channelId\)/);
  assert.match(repo,/\.eq\("account_phone",accountPhone\)/);
  assert.match(repo,/\.eq\("conversation_id",conversationId\)/);
  assert.match(repo,/const SHARED_PAGE_SIZE=24/);
});


test("Prévia de mensagens e filtro de operadores mostram formatação e totais da aba",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(inbox,/WhatsAppFormattedText text=\{item\.last_message/);
  assert.match(inbox,/operatorCounts\[person\.id\]\|\|0/);
  assert.match(inbox,/person\.name\.trim\(\)\.split\(\/\\s\+\/\)\[0\]/);
  assert.match(inbox,/department_filter:canManage\?departmentFilter:"all"/);
  assert.match(inbox,/canManage && <select aria-label="Filtrar departamento"/);
  assert.match(inbox,/onScroll=\{onConversationListScroll\}/);
  assert.match(inbox,/void refresh\(false,true\)/);
  assert.match(inbox,/page:append\?options\.page:0/);
  assert.match(inbox,/append\?\[\.\.\.current,\.\.\.enriched\]:enriched/);
  assert.match(inbox,/pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t/);
  assert.doesNotMatch(inbox,/Página anterior de conversas|Próxima página de conversas/);
  assert.match(inbox,/filter:filter as "in_att"\|"finished"\|"forwarded"/);
  assert.match(repo,/operator_counts\?: Record<string,number>/);
  assert.match(edge,/operator_counts:filterCounts/);
  assert.match(edge,/\.eq\("organization_id",org\)\.eq\("channel_id",requestedChannel\)/);
  assert.match(edge,/\.eq\("account_phone",account\)/);
});

test("Agenda WhatsApp tem área maior, menus CRM e rodapé fixo alinhado à paginação",()=>{
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  assert.match(contacts,/fixed inset-x-0 bottom-0 top-16/);
  assert.match(contacts,/h-full max-h-\[960px\] min-h-0/);
  assert.match(contacts,/max-w-\[1180px\]/);
  assert.match(contacts,/setCrmPanel\("registration"\)/);
  assert.match(contacts,/setCrmPanel\("equipments"\)/);
  assert.match(contacts,/setCrmPanel\("orders"\)/);
  assert.match(contacts,/setCrmEquipmentId\(item\.id\)/);
  assert.match(contacts,/flex min-h-0 flex-col/);
  assert.match(contacts,/min-h-\[58px\] shrink-0/);
  assert.doesNotMatch(contacts,/Nome importado por arquivo \(VCF\/Excel\/CSV\):/);
  assert.doesNotMatch(contacts,/Nome da agenda sincronizada:/);
  assert.doesNotMatch(contacts,/Nome público do WhatsApp:/);
  assert.doesNotMatch(contacts,/O nome salvo na Union tem prioridade/);
});

test("Histórico geral permanece acessível pelo contato e mostra todos os protocolos",()=>{
  const history=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactHistory.tsx");
  const contact=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactDetails.tsx");
  const directory=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(history,/Histórico geral do contato/);
  assert.match(history,/listUnionWhatsAppMessages\(organizationId,conversation\.id,/);
  assert.match(history,/conversation\.channel_id,conversation\.account_phone,null,state\.cursor\)/);
  assert.doesNotMatch(history,/protocolId:/);
  assert.match(history,/UnionWhatsAppProtocolHistory/);
  assert.match(history,/HistoryPager page=\{page\}/);
  assert.match(contact,/UnionWhatsAppContactHistory/);
  assert.match(directory,/UnionWhatsAppContactHistory/);
  assert.match(repository,/findUnionWhatsAppConversationByContact/);
  assert.match(repository,/\.eq\("chat_jid",chatJid\)/);
  assert.match(inbox,/variant="secondary" size="sm" title="Vincular OS deste cliente"/);
  assert.doesNotMatch(inbox,/title="Abrir OS vinculada"/,
    "O atalho OS no cabeçalho da conversa deve ser removido");
  assert.doesNotMatch(inbox,/aria-label="Protocolos do atendimento"/);
  assert.match(directory,/UnionWhatsAppContactHistory/);
});

test("Abrir WhatsApp pela OS ou Cadastros nao cria protocolo antes da primeira mensagem",()=>{
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");

  // A OS apenas consulta o cadastro. A tela completa fica em modo rascunho
  // sem nenhum protocolo até o envio explícito da primeira mensagem.
  assert.match(modal,/source\.kind==="order" \? "os_join" : "contact_join"/);
  const draft=read("src/features/whatsapp-channels/presentation/WhatsAppDraftConversation.tsx");
  assert.match(modal,/state\.status === "empty" && state\.canStart \? <WhatsAppDraftConversation/);
  assert.match(draft,/Nenhuma mensagem nesta conversa/);
  assert.match(draft,/aria-label="Mensagem"/);
  assert.match(draft,/onSubmit=\{event => \{ event\.preventDefault\(\); submit\(\); \}\}/);
  // Number verification may load a public/provider-authorized avatar without
  // creating a conversation. No other inbox operation is allowed in this draft.
  const draftCalls=[...draft.matchAll(/operateUnionWhatsAppInbox\s*\(/g)];
  assert.equal(draftCalls.length,1);
  assert.match(draft,/operateUnionWhatsAppInbox\(organizationId,crypto\.randomUUID\(\),"check_number",\{phone,shortcut_token:shortcutToken\}\)/);
  assert.doesNotMatch(draft,/startUnionWhatsAppWithFirstMessage|startUnionWhatsAppWithFirstAttachment/);
  assert.match(draft,/if \(starting \|\| !message\.trim\(\)\) return;/);
  assert.match(draft,/void onSend\(message\.trim\(\)\)/);
  assert.match(modal,/onSend=\{sendFirstMessage\}/);
  assert.doesNotMatch(modal,/onClick=\{startConversation\}|setDrafting\(true\)/);
  assert.match(modal,/await startUnionWhatsAppWithFirstMessage\(/);
  assert.match(modal,/!message\.trim\(\)/);

  // Reabrir uma conversa finalizada na OS tambem requer uma mensagem.
  const finished=inbox.slice(inbox.indexOf("const canStartFinished ="),inbox.indexOf("// Resolve the actual provider identity"));
  assert.match(finished,/canStartFinished/);
  assert.doesNotMatch(finished,/operateUnionWhatsAppInbox|startUnionWhatsAppWithFirstMessage/);
  assert.match(inbox,/conversationId=await startUnionWhatsAppWithFirstMessage\(/);
  assert.match(inbox,/canStartFinished \? renderConversationComposer\(true,true\)/);

  // O servidor confirma o envio antes de gravar protocolo ou reabrir conversa.
  const first=edge.slice(edge.indexOf("const firstMessage=typeof body.first_message"),
    edge.indexOf("const {data:created,error:createError}=previouslyKnown"));
  assert.match(first,/providerId=await signedBridge\(/);
  assert.ok(first.indexOf("providerId=await signedBridge(")<
    first.indexOf('upsert({organization_id:org,channel_id:channel.id'));
  assert.match(first,/first_message_sent:true/);
  assert.match(repository,/first_message:text,client_message_id:clientMessageId/);
  assert.doesNotMatch(repository.slice(repository.indexOf("export async function startUnionWhatsAppWithFirstMessage")),
    /,"send_text"/);
});

test("Painel Dados do contato usa chaves distintas e fechamento único sem capturadores órfãos",()=>{
  const drawer=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactDetails.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.ok(inbox.includes('key={`contact-details:${selected.id}`}'));
  assert.ok(inbox.includes('key={`crm-menu:${selected.id}`}'));
  assert.doesNotMatch(inbox,/<UnionWhatsApp(?:ContactDetails|CrmMenu) key=\{selected\.id\}/);
  assert.match(drawer,/const requestClose=useCallback/);
  assert.equal((drawer.match(/onClick=\{requestClose\}/g)||[]).length,2);
  assert.match(drawer,/event\.preventDefault\(\)/);
  assert.match(drawer,/event\.stopPropagation\(\)/);
  assert.match(drawer,/className="fixed inset-0 cursor-default bg-transparent"/);
  assert.doesNotMatch(drawer,/closeOnPointer|swallowClick|onOutside|setTimeout|onPointerDown=|event\.detail/);
  assert.doesNotMatch(drawer,/document\.addEventListener\("click"/);
  assert.match(drawer,/window\.addEventListener\("keydown",onKey,true\)/);
  assert.match(drawer,/window\.removeEventListener\("keydown",onKey,true\)/);
  assert.match(drawer,/activeDialog!==drawerRef\.current/);
  assert.match(inbox,/onClose=\{closeContactDetails\}/);
});

test("o handler real fecha em click de mouse ou teclado e consome somente esse evento",async()=>{
  const {transform}=await import("esbuild");
  const source=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactDetails.tsx");
  const start=source.indexOf("  const requestClose=useCallback");
  const snippet=source.slice(start,source.indexOf("  useEffect",start));
  const {code}=await transform(snippet+"\nreturn requestClose;",{loader:"tsx"});
  let closes=0;
  const close=new Function("useCallback","onClose",code)(fn=>fn,()=>closes++);
  for(const detail of [0,1]){
    const event=new Event("click",{cancelable:true,bubbles:true});
    Object.defineProperty(event,"detail",{value:detail});
    close(event);
    assert.equal(event.defaultPrevented,true);
    assert.equal(event.cancelBubble,true);
  }
  assert.equal(closes,2);
});

test("o listener real de Escape limpa dez montagens e respeita outro diálogo ativo",async()=>{
  const {transform}=await import("esbuild");
  const source=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactDetails.tsx");
  const start=source.indexOf('  useEffect(()=>{\n    if(inline||preview)return;');
  assert.ok(start>=0);
  const ending='  },[requestClose,preview,inline]);';
  const snippet=source.slice(start,source.indexOf(ending,start)+ending.length);
  const {code}=await transform(snippet,{loader:"tsx"});
  const listeners=new Set();
  const fakeWindow={
    addEventListener:(type,handler,capture)=>{assert.equal(type,"keydown");assert.equal(capture,true);listeners.add(handler);},
    removeEventListener:(type,handler,capture)=>{assert.equal(type,"keydown");assert.equal(capture,true);listeners.delete(handler);},
  };
  const panel={contains:()=>false};
  class FakeElement { closest(){return {contains:()=>false};} }
  let closes=0;
  for(let i=0;i<10;i++){
    let cleanup;
    new Function("useEffect","inline","preview","drawerRef","window","Element","requestClose",code)(
      fn=>{cleanup=fn();},false,null,{current:panel},fakeWindow,FakeElement,()=>closes++);
    assert.equal(listeners.size,1);
    const handler=[...listeners][0];
    handler({key:"Escape",defaultPrevented:false,target:new FakeElement()});
    assert.equal(closes,i,"outro modal possui seu próprio Escape");
    handler({key:"Escape",defaultPrevented:false,target:null});
    assert.equal(closes,i+1);
    cleanup();
    assert.equal(listeners.size,0);
  }
});

test("Ações Editar e Nova adotam contraste compartilhado em todo CRM escuro",()=>{
  const css=read("src/styles/index.css");
  const admin=read("src/shared/ui/admin/AdminLayout.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(admin,/data-admin-button-variant=\{effectiveVariant\}/);
  assert.match(admin,/const effectiveVariant = pauseOrDeactivate \? "warning" : variant/);
  assert.match(admin,/data-admin-icon-button-variant=\{effectiveVariant\}/);
  assert.match(css, /html\[data-admin-theme="dark"\]\s*\{[^}]*--border:\s*#303c4f;/);
  assert.ok((css.match(/--border:\s*#303c4f;/g)||[]).length>=2,"tema escuro e portais mantêm a mesma borda");
  assert.match(css,/\.admin-crm\.dark button:is\(\[aria-label\^="Editar"\]/);
  assert.match(css,/color: #bac6ff/);
  assert.match(css,/data-admin-button-variant="secondary"/);
  assert.match(inbox,/<button type="button" title="Nova conversa" aria-label="Nova conversa"[\s\S]*?className="inline-flex h-8 w-8 items-center justify-center rounded-md text-primary hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-primary"/);
  assert.match(inbox,/variant="tertiary" size="sm" title="Editar contato" aria-label="Editar contato"/);
  assert.doesNotMatch(inbox,/border-primary\/25 bg-primary\/10 px-2 text-\[11px\] font-bold text-primary/);
});

test("Dados de cadastro no WhatsApp exibem endereço completo, CPF/CNPJ e CEP mascarados",async()=>{
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const menu=read("src/features/whatsapp-channels/presentation/UnionWhatsAppCrmMenu.tsx");
  const formatSource=read("src/features/whatsapp-channels/domain/crm-contact-format.ts");
  const lookupStart=edge.indexOf('if(action==="contacts_crm_match")');
  const lookup=edge.slice(lookupStart,edge.indexOf('if(action==="contacts_list")',lookupStart));
  assert.match(lookup,/permissions\.has\("customers\.view"\)/);
  assert.match(lookup,/\.eq\("organization_id",org\)\.eq\("id",customerId\)/);
  assert.match(lookup,/addresses:customer_addresses\(id,street,number,complement,neighborhood,city,state,zip_code,reference,is_default\)/);
  assert.match(contacts,/addresses\?:CrmContactAddress\[\]\|null/);
  assert.match(contacts,/formatCrmDocument\(crmData\.customer\.cnpj\|\|crmData\.customer\.document\)/);
  assert.match(contacts,/formatCrmFullAddress\(address\)/);
  assert.match(contacts,/orderedCrmAddresses\(crmData\.customer\.addresses\)/);
  assert.match(menu,/formatCrmFullAddress\(address\)/);
  assert.match(menu,/formatCrmDocument\(customer\.cnpj \|\| customer\.document\)/);
  for(const [path,source] of [
    ["UnionWhatsAppContactsDialog.tsx",contacts],
    ["UnionWhatsAppCrmMenu.tsx",menu],
    ["crm-contact-format.ts",formatSource],
  ])assert.ok((await transformWithEsbuild(source,path,{loader:path.endsWith(".tsx")?"tsx":"ts"})).code.length>0);
  // Executar o formatador real usando o módulo de formatação compartilhado.
  const shared=await transformWithEsbuild(read("src/shared/domain/formatters.ts"),"formatters.ts",{loader:"ts"});
  const url="data:text/javascript;base64,"+Buffer.from(shared.code).toString("base64");
  const standalone=formatSource.replace('from "@/shared/domain/formatters"',`from "${url}"`);
  const compiled=await transformWithEsbuild(standalone,"crm-contact-format.ts",{loader:"ts"});
  const formatter=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
  assert.equal(formatter.formatCrmDocument("00267077564"),"002.670.775-64");
  assert.equal(formatter.formatCrmDocument("12345678000195"),"12.345.678/0001-95");
  assert.equal(formatter.formatCrmCep("49160442"),"49160-442");
  assert.equal(formatter.formatCrmCep("49160-442"),"49160-442");
  const address={street:"Rua 28",number:"232",neighborhood:"Parque Dos Faróis",
    city:"Nossa Senhora Do Socorro",state:"SE",zip_code:"49160442",is_default:true};
  assert.equal(formatter.formatCrmFullAddress(address),
    "Rua 28, 232 · Parque Dos Faróis · Nossa Senhora Do Socorro - SE · CEP 49160-442");
  assert.equal(formatter.orderedCrmAddresses([
    {id:"secondary",is_default:false},{id:"primary",is_default:true},
  ])[0].id,"primary");
});

test("WhatsApp abre a mesma Nova OS flutuante pela linha Dados do CRM, sem protocolo duplicado",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const crm=read("src/features/whatsapp-channels/presentation/UnionWhatsAppCrmMenu.tsx");
  const orderModal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const orderEditor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  // Mesmo TabOrders com dialogo flutuante usado pela OS, não um formulário paralelo.
  for(const source of [inbox,orderModal])
    assert.match(source,/import\("@\/features\/orders\/presentation\/TabOrders"\)/);
  assert.match(inbox,/const EmbeddedNewOrder = lazy/);
  assert.match(inbox,/initialOrderId="new"/);
  assert.match(inbox,/initialCustomerId=\{newOrder\.customerId\}/);
  assert.match(inbox,/organizationIdOverride=\{newOrder\.organizationId\}/);
  assert.match(inbox,/detailOnly embeddedCreate/);
  assert.match(orderEditor,/draggable floating modal showOverlay=\{false\}/);
  // Match único e autorizado: nenhum CPF/número é inventado quando não há cadastro.
  assert.match(inbox,/operateUnionWhatsAppInbox\(org,threadId,"customer_match",\{customer_id_only:true\}\)/);
  assert.match(inbox,/hasCached && !cached\.ambiguous/);
  assert.match(inbox,/!result\.ambiguous \? result\.matched_customer_id \|\| result\.customer\?\.id \|\| null : null/);
  assert.match(inbox,/const canViewCustomer=hasPermission\("customers\.view"\)/);
  const open=inbox.slice(inbox.indexOf("const openNewOrderFromConversation=()=>{"),inbox.indexOf("  useEffect(()=>{",inbox.indexOf("const openNewOrderFromConversation=()=>{")));
  assert.match(open,/setNewOrder\(\{customerId,customerLookup/);
  assert.doesNotMatch(open,/await import\(/);
  assert.match(inbox,/initialCustomerLookup=\{newOrder\.customerLookup\}/);
  assert.match(inbox,/onNewOrder=\{hasPermission\("orders.create"\) \? \(embedded \? onEmbeddedNewOrder :/);
  assert.match(crm,/onNewOrder\?: \(\) => void/);
  assert.match(crm,/aria-label="Nova OS pelo atendimento"/);
  assert.match(crm,/disabled=\{Boolean\(newOrderLoading \|\| newOrderDisabled\)\}/);
  assert.match(inbox,/newOrderDisabled=\{embedded \? embeddedNewOrderDisabled : Boolean\(newOrder&&!detachedNewOrder\.detached\)\}/);
  assert.equal((orderModal.match(/onEmbeddedNewOrder=\{/g)||[]).length,2);
  const modalHeader=orderModal.slice(orderModal.indexOf("const headerActions="),orderModal.indexOf("const content="));
  assert.doesNotMatch(modalHeader,/Nova OS|openNewOrder/);
  assert.match(inbox,/useEffect\(\(\)=>setNewOrder\(null\),\[activeOrganizationId\]\)/);
  assert.match(crm,/onClick=\{event=>\{event\.stopPropagation\(\);onNewOrder\(\);\}\}/);
  assert.match(crm,/<AdminButton variant="tertiary" size="sm"/);
  assert.doesNotMatch(crm,/flex-1 items-center gap-2 text-left text-xs font-semibold/);
  const rowStart=crm.indexOf('<div ref={menuRef} className="relative">');
  const rowEnd=crm.indexOf('{open && <div id={regionId}',rowStart);
  assert.ok(rowStart>=0 && rowEnd>rowStart,"A linha Dados do CRM deve existir");
  const crmRow=crm.slice(rowStart,rowEnd);
  const caret=crmRow.indexOf('<ChevronDown');
  const newOrder=crmRow.indexOf('aria-label="Nova OS pelo atendimento"');
  const newContact=crmRow.indexOf('{onNewContact && <AdminButton');
  assert.ok(caret>=0 && newOrder>caret && newContact>newOrder,
    "Nova OS deve ficar após a seta e Novo contato após Nova OS");
  assert.match(crmRow,/flex min-w-0 flex-wrap items-center gap-2/);
  assert.match(crmRow.slice(newContact),/Novo contato/);
  assert.doesNotMatch(inbox,/aria-label="Protocolos do atendimento"/);
  assert.match(inbox,/UnionWhatsAppContactsDialog/);
});

// Execute the actual count-refresh callback with deferred RPCs, without a browser
// or production connection. The refs remain shared across account transitions.
function countRefreshHarness(){
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const body=provider.match(/const refreshCounts=useCallback\(async\(force=false\)=>\{([\s\S]*?)\n  \},\[enabled,organizationId,channelId,channelPhone,accountKey,user\?\.id\]\);/)[1];
  const refs={
    disposedRef:{current:false},currentAccountRef:{current:"A"},
    countsInFlightRef:{current:null},countsScopeRef:{current:""},
    lastCountsRef:{current:0},countsRetryAfterRef:{current:0},
  };
  const pending=[],results=[];
  const listUnionWhatsAppConversationCounts=(...args)=>new Promise((resolve,reject)=>pending.push({args,resolve,reject}));
  const create=new Function("env",`const {user,enabled,organizationId,channelId,channelPhone,accountKey,disposedRef,currentAccountRef,countsInFlightRef,countsScopeRef,lastCountsRef,countsRetryAfterRef,listUnionWhatsAppConversationCounts,setCounts}=env; return async(force=false)=>{${body}};`);
  const forAccount=accountKey=>{
    refs.currentAccountRef.current=accountKey;
    return create({...refs,user:{id:"viewer"},enabled:true,organizationId:accountKey,channelId:"channel",channelPhone:"phone",accountKey,listUnionWhatsAppConversationCounts,setCounts:value=>results.push(value)});
  };
  return {refs,pending,results,forAccount};
}

test("Count refresh starts the new account immediately while the previous account RPC is pending",async()=>{
  const h=countRefreshHarness();
  const first=h.forAccount("A")(true);
  const second=h.forAccount("B")(true);
  assert.equal(h.pending.length,2);
  h.pending[0].resolve({total:10});h.pending[1].resolve({total:20});
  await Promise.all([first,second]);
  assert.deepEqual(h.results,[{total:20}]);
});

test("An obsolete tenant request cannot unlock a newer count request",async()=>{
  const h=countRefreshHarness();
  const first=h.forAccount("A")(true);
  // Match the provider's tenant-reset effect before its new channel resolves.
  h.refs.countsInFlightRef.current=null;
  h.refs.lastCountsRef.current=0;h.refs.countsRetryAfterRef.current=0;
  const refresh=h.forAccount("B");
  const second=refresh(true);
  h.pending[0].resolve({total:10});await first;
  const duplicate=refresh(true);
  assert.equal(h.pending.length,2,"only one RPC may run for the current account");
  await duplicate;
  h.pending[1].resolve({total:20});await second;
});

test("An obsolete count failure cannot put the current account into backoff",async()=>{
  const h=countRefreshHarness();
  const first=h.forAccount("A")(true);
  h.refs.countsInFlightRef.current=null;
  const refresh=h.forAccount("B");
  const second=refresh(true);
  h.pending[1].resolve({total:20});await second;
  h.pending[0].reject(new Error("old request failed"));await first;
  const third=refresh(true);
  assert.equal(h.pending.length,3);
  h.pending[2].resolve({total:21});await third;
});

test("Count refresh preserves current-account throttle and failure backoff",async()=>{
  const h=countRefreshHarness(),refresh=h.forAccount("A");
  const first=refresh(true);
  await refresh(true);assert.equal(h.pending.length,1);
  h.pending[0].resolve({total:1});await first;
  await refresh();assert.equal(h.pending.length,1);
  const forced=refresh(true);assert.equal(h.pending.length,2);
  h.pending[1].reject(new Error("current request failed"));await forced;
  await refresh(true);assert.equal(h.pending.length,2);
});

test("The activity provider leaves initial counts to the visible full inbox",()=>{
  const provider=read("src/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider.tsx");
  const effect=provider.match(/useEffect\(\(\)=>\{\n    if\(!channelId\|\|!channelPhone\|\|!enabled[^\n]*\n    void refreshCounts\(true\);\n  \},\[channelId,channelPhone,enabled,refreshCounts\]\);/)[0];
  let requests=0;
  const run=new Function("pageOpenRef","channelId","channelPhone","enabled","refreshCounts","useEffect",effect);
  for(const pageOpen of [true,false]){
    run({current:pageOpen},"channel","phone",true,()=>{requests++;},callback=>callback());
    assert.equal(requests,pageOpen?0:1);
  }
});


test("A OS abre um chat completo de rascunho e só inicia após o primeiro envio confirmado", () => {
  const draft = read("src/features/whatsapp-channels/presentation/WhatsAppDraftConversation.tsx");
  const repository = read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(modal, /state\.status === "empty" && state\.canStart \? <WhatsAppDraftConversation/);
  assert.match(modal, /onSend=\{sendFirstMessage\}/);
  assert.doesNotMatch(modal, /<label[^>]*>Primeira mensagem<\/label>|onClick=\{startConversation\}/);
  assert.match(draft, /Nenhuma mensagem nesta conversa/);
  assert.match(draft, /aria-label="Mensagem"/);
  assert.match(draft, /aria-label="Selecionar emoji"/);
  assert.match(draft, /Mensagens rápidas/);
  assert.match(draft, /onSubmit=\{event => \{ event\.preventDefault\(\); submit\(\); \}\}/);
  assert.match(modal, /startUnionWhatsAppWithFirstMessage\(/);
  assert.match(modal, /const firstSendIdRef = useRef/);
  assert.match(repository, /client_message_id:clientMessageId/);
  const start = edge.slice(edge.indexOf('if(action==="start")'));
  assert.match(start, /const firstMessage=typeof body\.first_message==="string"/);
  assert.match(start, /providerId=await signedBridge/);
  assert.match(start, /first_message_sent:true/);
});

function receiptUpdateHarness(){
  const webhook=read("supabase/functions/union-whatsapp-webhook/index.ts");
  const start=webhook.indexOf('let query = admin.from("union_whatsapp_messages")');
  const end=webhook.indexOf('if(receiptError) throw receiptError;',start);
  assert.ok(start>=0 && end>start,"execute the real receipt UPDATE block");
  const AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
  const apply=new AsyncFunction("admin","channel","channelId","accountPhone","receiptThread","uniqueIds","state",
    webhook.slice(start,end+'if(receiptError) throw receiptError;'.length));
  const scope={organization_id:"org",channel_id:"channel",account_phone:"phone",conversation_id:"thread",direction:"outgoing"};
  const rows=[null,"sent","delivered","read"].map((delivery_status,index)=>({
    ...scope,provider_message_id:"batch-"+index,delivery_status,
  }));
  for(const [field,value] of Object.entries({organization_id:"other-org",channel_id:"other-channel",account_phone:"other-phone",conversation_id:"other-thread",direction:"incoming"})){
    rows.push({...scope,[field]:value,provider_message_id:"excluded-"+field,delivery_status:"sent"});
  }
  rows.push({...scope,provider_message_id:"outside-batch",delivery_status:"sent"});
  const writes=[];
  const admin={from(table){
    assert.equal(table,"union_whatsapp_messages");
    const filters=[];
    let patch;
    const query={
      update(value){patch=value;return query;},
      eq(column,value){filters.push(row=>row[column]===value);return query;},
      // SQL comparisons exclude NULL; treating null !== value as SQL true
      // would hide the original nullable-status bug.
      neq(column,value){filters.push(row=>row[column]!==null && row[column]!==value);return query;},
      in(column,values){filters.push(row=>values.includes(row[column]));return query;},
      or(expression){
        const match=/^delivery_status\.is\.null,delivery_status\.in\.\(([^)]+)\)$/.exec(expression);
        assert.ok(match,"status alternatives must be one server-side NULL-or-IN predicate");
        const accepted=match[1].split(",");
        filters.push(row=>row.delivery_status===null || accepted.includes(row.delivery_status));
        return query;
      },
      then(resolve,reject){
        // Evaluate filters at UPDATE execution, as a database does after
        // locking a row, rather than taking a stale preliminary snapshot.
        for(const row of rows)if(filters.every(matches=>matches(row))){
          writes.push(row.provider_message_id);Object.assign(row,patch);
        }
        return Promise.resolve({error:null}).then(resolve,reject);
      },
    };
    return query;
  }};
  const ids=rows.filter(row=>row.provider_message_id!=="outside-batch").map(row=>row.provider_message_id);
  const run=state=>apply(admin,{organization_id:"org"},"channel","phone",{id:"thread"},ids,state);
  return {rows,writes,run};
}

test("Delivered receipt updates nullable/sent batch rows once and preserves every tenant boundary",async()=>{
  const h=receiptUpdateHarness();
  await h.run("delivered");
  assert.deepEqual(h.rows.slice(0,4).map(row=>row.delivery_status),["delivered","delivered","delivered","read"]);
  assert.deepEqual(h.writes,["batch-0","batch-1"]);
  await h.run("delivered");
  assert.deepEqual(h.writes,["batch-0","batch-1"],"receipt replay must perform no further writes");
  assert.ok(h.rows.slice(4).every(row=>row.delivery_status==="sent"));
});

test("Read receipt advances nullable/sent/delivered rows once, including concurrent replay",async()=>{
  const h=receiptUpdateHarness();
  await Promise.all([h.run("read"),h.run("read")]);
  assert.deepEqual(h.writes,["batch-0","batch-1","batch-2"]);
  assert.ok(h.rows.slice(0,4).every(row=>row.delivery_status==="read"));
  await h.run("read");await h.run("delivered");
  assert.deepEqual(h.writes,["batch-0","batch-1","batch-2"],"replays and delayed delivery cannot downgrade read");
  assert.ok(h.rows.slice(4).every(row=>row.delivery_status==="sent"));
});


test("Verificação de WhatsApp exibe selo dentro do campo e só mostra perfil abaixo quando disponível", () => {
  const ui = read("src/features/whatsapp-channels/presentation/WhatsAppNumberVerification.tsx");
  const field = read("src/shared/ui/admin/AdminFormControls.tsx");
  assert.match(ui,/export function VerifiedWhatsAppPhoneInput/);
  assert.match(ui,/<FPhoneInput \{\.\.\.inputProps\} value=\{value\} statusAccessory=\{inlineStatus\}/);
  assert.match(field,/rightActionWide/);
  assert.match(field,/statusAccessory/);
  assert.match(field,/pr-\[194px\]/);
  assert.match(ui,/WhatsApp confirmado/);
  assert.match(ui,/Não encontrado/);
  assert.match(ui,/const showProfile = result\?\.kind === "registered" && Boolean\(result\.name \|\| result\.avatar\)/);
  assert.match(ui,/\{showProfile && result\?\.kind === "registered"/);
  assert.doesNotMatch(ui,/Número confirmado no WhatsApp<\/span>/);
  for(const path of [
    "src/features/orders/presentation/QuickCustomerModal.tsx",
    "src/features/customers/presentation/CreateCustomerPage.tsx",
    "src/features/orders/presentation/OrderCustomerSection.tsx",
    "src/features/registrations/presentation/RegistrationEditor.tsx",
  ]) {
    const form = read(path);
    assert.match(form,/<VerifiedWhatsAppPhoneInput (?:verificationMode=\{creating \? "create" : "edit"\} |verificationMode="edit" )?label="WhatsApp"/);
    assert.doesNotMatch(form,/<WhatsAppNumberVerification phone=/);
  }
});


test("Permissões de contatos e botão Novo não bloqueiam abertura pela OS",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const migration=read("supabase/migrations-archive/20261118154500_union_whatsapp_contact_action_permissions.sql");
  assert.match(edge,/start_new_conversation:\[false,true\]/);
  assert.match(edge,/create_contacts:\[true,true\]/);
  assert.match(edge,/const requiredCapability=action==="contacts_save"/);
  assert.match(edge,/\? "create_contacts"/);
  assert.match(edge,/action==="start" && typeof body\.first_message!=="string"/);
  assert.match(edge,/\? "start_new_conversation" : required\[action\]/);
  assert.match(edge,/const numberCheckAllowed=\(action==="check_number" \|\| action==="number_verification_status"\) &&/);
  assert.match(inbox,/canAction\("start_new_conversation"\) && <button type="button" title="Nova conversa" aria-label="Nova conversa" onClick=\{\(\) => \{[\s\S]*?setNewConversationOpen\(true\);/);
  assert.match(inbox,/!canAction\("start_new_conversation"\) \|\| !contact\.contact_phone/);
  assert.match(inbox,/canCreate=\{canAction\("create_contacts"\)\}/);
  assert.match(inbox,/canEdit=\{canAction\("manage_contacts"\)\}/);
  assert.match(contacts,/\{canCreate && <button type="button" aria-label="Adicionar contato"/);
  assert.match(contacts,/\(creating \? canCreate : canEdit\)/);
  assert.match(migration,/'create_contacts','Criar contatos'/);
  assert.match(migration,/'start_new_conversation','Iniciar conversa pelo botão Novo'/);
  assert.match(migration,/set label='Editar contatos'/);
  assert.match(migration,/set label='Iniciar atendimentos pela OS e Cadastros'/);
  assert.match(modal,/startUnionWhatsAppWithFirstMessage/);
  assert.match(edge,/can_start:!selectedLinkedConversation&&canSend/);
});


test("Gestor + Operador possui matriz independente no UI, servidor e RLS",()=>{
  const ui=read("src/features/whatsapp-channels/presentation/WhatsAppRolePermissions.tsx");
  const migration=read("supabase/migrations-archive/20261118160000_whatsapp_independent_combined_role.sql");
  assert.match(ui,/type Role = "manager" \| "operator" \| "both"/);
  assert.match(ui,/const roles: Role\[\] = \["manager", "operator", "both"\]/);
  assert.match(ui,/initial\.both\[item\.key\] = item\.both/);
  assert.match(ui,/both: rows\.filter/);
  assert.match(ui,/const selected = \(key: string\) => Boolean\(draft\[profile\]\[key\]\)/);
  assert.match(ui,/onClick=\{\(\) => toggle\(profile,item\.key,!selected\(item\.key\)\)\}/);
  assert.doesNotMatch(ui,/draft\.manager\[key\] \|\| draft\.operator\[key\]/);
  assert.doesNotMatch(ui,/profile === "both" \|\| profile !== "both"/);
  assert.match(edge,/return roleAllowed\(staffRole,capability\)/);
  assert.match(edge,/if\(role!=="manager" && role!=="operator" && role!=="both"\)/);
  assert.match(edge,/both:savedOverrides\.get\("both:"\+def\.key\)/);
  assert.match(edge,/const selfCanStillManage=Boolean\(staffRole && proposedManagement\(staffRole\)\)/);
  assert.match(migration,/check \(staff_role in \('manager','operator','both'\)\)/);
  assert.match(migration,/on conflict \(organization_id,staff_role,capability\) do nothing/);
  assert.match(migration,/b\.staff_role='both' and coalesce\(combo\.enabled/);
  assert.doesNotMatch(migration,/b\.staff_role in \('manager','both'\)/);
});


test("CRM WhatsApp verification persists by organization and number without rechecking an edited record",()=>{
  const ui=read("src/features/whatsapp-channels/presentation/WhatsAppNumberVerification.tsx");
  const reg=read("src/features/registrations/presentation/RegistrationEditor.tsx");
  const order=read("src/features/orders/presentation/OrderCustomerSection.tsx");
  const detail=read("src/features/customers/presentation/CustomerDetailsPage.tsx");
  const migration=read("supabase/migrations-archive/20261118174500_whatsapp_crm_number_verification.sql");
  assert.match(edge,/if\(action==="number_verification_status"\)/);
  assert.match(edge,/"union_whatsapp_crm_number_verifications"/);
  assert.match(edge,/\.upsert\(\{organization_id:org,phone_e164:inputE164/);
  assert.match(edge,/phone_e164:inputE164/);
  assert.match(edge,/\.eq\("organization_id",org\)\.eq\("phone_e164",phone\)/);
  assert.match(ui,/verificationMode = "create"/);
  assert.match(ui,/if \(verificationMode === "create"\)/);
  assert.match(ui,/"number_verification_status"/);
  assert.match(ui,/onClick=\{verifyManually\}/);
  assert.match(ui,/WhatsApp confirmado/);
  assert.match(ui,/if \(requestVersion\.current !== version \|\| currentKey\.current !== key\) return/);
  assert.match(reg,/verificationMode=\{creating \? "create" : "edit"\}/);
  assert.match(order,/verificationMode="edit"/);
  assert.match(detail,/VerifiedWhatsAppPhoneInput verificationMode="edit"/);
  assert.match(migration,/enable row level security/);
  assert.match(migration,/revoke all on public\.union_whatsapp_crm_number_verifications from anon,authenticated/);
});


test("OS usa somente o cabeçalho da conversa e mostra Trocar número apenas para múltiplos destinos",()=>{
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(modal,/if\(recipients\.length>1\)set\(\{status:"choosing",recipients\}\)/);
  assert.match(modal,/else if\(recipients\.length===1\)void chooseOrderRecipient\(recipients\[0\]\)/);
  assert.doesNotMatch(modal,/\{source\.kind==="order" && chosenRecipient && <div className="flex shrink-0 items-center gap-3/);
  assert.match(modal,/onChangeRecipient=\{source\.kind==="order" && orderRecipients\.length>1/);
  assert.match(inbox,/\{embedded && onChangeRecipient && <AdminButton variant="secondary"/);
  assert.match(inbox,/title="Escolher outro número desta OS"/);
});

test("nome editado na Union precede CRM e WhatsApp em contatos e conversas",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const sql=read("supabase/migrations-archive/20261118185000_union_whatsapp_crm_name_priority.sql");
  assert.match(edge,/if\(action==="contact_names_batch"\)/);
  assert.match(edge,/resolved_names:union_whatsapp_resolved_names\(name,source,audience\)/);
  assert.match(edge,/const preferredResolvedName=\(rows:any\[\]\)=>rows.find\(row=>row.audience==="crm"\)\|\|rows.find\(row=>row.audience==="inbox"\)/);
  assert.match(edge,/preferredResolvedName\(row.resolved_names\|\|\[\]\)/);
  assert.match(edge,/crm_name:crm\.get\(contactPhoneKey\(row\.contact_phone\)\)/);
  assert.match(contacts,/contact\.display_name \|\| contact\.crm_name \|\| contact\.device_name/);
  assert.match(inbox,/"contact_names_batch"/);
  assert.match(inbox,/contactNameCacheRef/);
  assert.match(edge,/const preferredName=knownContact\?\.display_name \|\| crmName \|\|/);
  assert.match(edge,/knownContact\?\.profile_name \|\| verified\.verified_name \|\| customerName/);
  assert.doesNotMatch(edge,/persistManualName/);
  assert.match(edge,/if\(resolved && resolved.source!=="phone"\)return json\(\{success:true,contact_name:resolved.name\}\)/);
  assert.match(sql,/having count\(distinct b\.id\)=1/);
  assert.match(sql,/revoke all on function public\.union_whatsapp_crm_names_batch/);
});


test("Abas usam cache curto, Não lidas consulta todas as páginas e não fecha a conversa",()=>{
  const ui=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(repo,/UnionWhatsAppInboxFilter=.*"unread"/);
  assert.match(repo,/if\(options\.filter==="unread"\)\{/);
  assert.match(repo,/query=query\.gt\("unread_count",0\)/);
  assert.match(repo,/\.range\(page\*pageSize,\(page\+1\)\*pageSize\)/);
  assert.match(ui,/Ver todas as conversas não lidas/);
  assert.match(ui,/conversationPageCacheRef/);
  assert.match(ui,/Date\.now\(\)-cached\.savedAt<45_000/);
  assert.match(ui,/conversationPageCacheRef\.current\.clear\(\)/);
  assert.match(ui,/if\(selectedFallback\?\.id===selectedId\)return/);
  assert.match(ui,/if\(selectedInPage\)setSelectedFallback\(selectedInPage\)/);
  assert.match(ui,/setSelectedFallback\(item\);setSelectedId\(item\.id\)/);
  assert.doesNotMatch(ui,/setSelectedId\(null\);setConversationPage\(0\);setFilter\(item\.value\)/);
  assert.doesNotMatch(ui,/setSelectedId\(null\);setConversationPage\(p=>p\+1\)/);
});


test("OS abre WhatsApp destacável apenas no desktop e reintegra sem expor telefone na URL",()=>{
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const popout=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppOrderPage.tsx");
  const app=read("src/app/App.tsx");
  const manager=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppWindowManager.ts");
  assert.match(modal,/window\.open\(detachedWhatsAppOrderUrl/);
  assert.match(modal,/const canDetach=!compactWindow && source.kind==="order"/);
  assert.match(modal,/draggable=\{!compactWindow\} floating=\{!compactWindow\} modal=\{!compactWindow\} hideHeader=/);
  assert.match(manager,/admin\/whatsapp-destacado/);
  assert.match(modal,/className="admin-desktop-window-control hidden md:inline-flex" aria-label="Destacar janela"/);
  assert.match(modal,/data-whatsapp-detached-order=\{orderId\}/);
  assert.match(modal,/onReintegrate\(chosenRecipient,signatureLink\?currentSignatureDraft\(\):undefined\)/);
  assert.match(popout,/UnionWhatsAppActivityProvider/);
  assert.match(popout,/WhatsAppConversationModal/);
  assert.match(app,/detachedOrderMatch=location\.pathname\.match/);
  assert.match(app,/DetachedWhatsAppOrderPage/);
  assert.match(app,/if \(activeOrganization && accessWindow && !accessWindow\.allowed\)/);
});

test("Janela destacada preserva os documentos da OS e reanexa pelo evento validado",()=>{
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const manager=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppWindowManager.ts");
  const popout=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppOrderPage.tsx");
  assert.match(manager,/event\.origin!==window\.location\.origin/);
  assert.match(manager,/event\.source!==current\.popup/);
  assert.match(manager,/union-whatsapp-detached-document/);
  assert.match(manager,/context\.source\.documentOptions\?\.some/);
  assert.match(manager,/context\.source\.prepareDocument\(message\.templateId\)/);
  assert.match(manager,/window\.dispatchEvent\(new CustomEvent\(REATTACH_EVENT/);
  assert.match(popout,/event\.source!==opener/);
  assert.match(popout,/onReintegrate=\{reintegrate\}/);
  assert.match(popout,/prepareDocument:documentOptions\.length>0\?prepareDocument:undefined/);
});


test("Janela WhatsApp destacada aplica o layout desktop do compositor em 768px sem mudar o mobile",()=>{
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const detached=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppOrderPage.tsx");
  assert.match(modal,/detachedWindow=\{detached\}/);
  assert.match(inbox,/detachedWindow = false/);
  assert.match(inbox,/detachedWindow \? "md:flex-nowrap" : ""/);
  assert.match(inbox,/detachedWindow \? "md:hidden" : ""/);
  assert.match(inbox,/detachedWindow \? "md:order-none md:text-sm" : ""/);
  assert.match(inbox,/detachedWindow \? "md:order-none" : ""/);
  assert.match(detached,/unionworld\.admin\.theme/);
  assert.match(detached,/window\.addEventListener\("storage",update\)/);
  assert.match(detached,/document\.documentElement\.classList\.toggle\("dark",darkTheme\)/);
});


test("WhatsApp mantém reintegração e usa um único pop-up no desktop",()=>{
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const manager=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppWindowManager.ts");
  const popup=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppOrderPage.tsx");
  assert.match(modal,/reuseDetachedWhatsAppWindow\(next\)/);
  assert.match(modal,/registerDetachedWhatsAppWindow\(popup,\{\.\.\.context,source:\{\.\.\.context.source,documentOptions:options\?\?context.source.documentOptions,initialMessage:context.source.signatureLink\?draft\?\?context.source.initialMessage:context.source.initialMessage\}\}\)/);
  assert.match(manager,/current\.context!==context/);
  assert.match(manager,/documentOptions:options/);
  assert.match(modal,/detachedWhatsAppPopupName\(\)/);
  assert.match(modal,/if\(!canDetach \|\| source.kind!=="order"\)return;/);
  assert.match(modal,/popup=yes,width=1120,height=850,resizable=no/);
  assert.match(manager,/let session:Session\|null=null/);
  assert.match(manager,/const popupName="union_whatsapp_detached_"/);
  assert.match(manager,/current\.context=context/);
  assert.match(manager,/union-whatsapp-detached-switch/);
  assert.match(manager,/current\.popup\.focus\(\)/);
  assert.match(manager,/if\(session\.popup\.closed\)/);
  assert.match(popup,/message\.type==="union-whatsapp-detached-switch"/);
  assert.match(popup,/setCurrentOrderId\(nextId\)/);
  assert.match(popup,/window\.history\.replaceState/);
  assert.match(popup,/key=\{currentOrderId\+\(signatureContext\?":signature":""\)\}/);
  assert.match(manager,/message\.type==="union-whatsapp-detached-document"/);
  assert.match(manager,/message\.type==="union-whatsapp-detached-reintegrate"/);
});

test("Permissao propria de grupos, fotos privadas e wallpaper sem sobreposicao escura",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const groups=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupsInbox.tsx");
  const chat=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupChat.tsx");
  const avatar=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupAvatar.tsx");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  assert.match(inbox,/canAction\("manage_groups"\)/);
  assert.match(edge,/contacts_groups:"manage_groups"/);
  assert.match(groups,/aria-modal="false"/);
  assert.doesNotMatch(groups,/bg-black\/35/);
  assert.doesNotMatch(groups,/aria-label="Atualizar grupos"/);
  assert.match(chat,/whatsapp-chat-pattern\.svg/);
  assert.match(avatar,/contacts_groups_avatar/);
});

test("Contatos tem um unico fluxo e abre a conversa global fora do filtro e pagina",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const groupChat=read("src/features/whatsapp-channels/presentation/UnionWhatsAppGroupChat.tsx");
  assert.doesNotMatch(contacts,/setTab\("groups"\)|setGroupsLoading|groups\.filter/);
  assert.match(contacts,/animate-spin text-primary/);
  assert.match(contacts,/openingConversation/);
  assert.match(inbox,/await findUnionWhatsAppConversationByContact/);
  assert.match(inbox,/setSelectedFallback\(withCachedContactName\(existing\)\)/);
  assert.match(inbox,/setSelectedId\(existing\.id\)/);
  assert.match(inbox,/setProtocolFilter\(null\)/);
  assert.match(inbox,/setConversationPage\(0\)/);
  assert.doesNotMatch(groupChat,/group_command:"history"|history_available|setInterval/);
});

test("WhatsApp multiline cresce o compositor para cima e reduz somente o historico visivel",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(inbox,/min-h-0 min-w-0 flex-col overflow-hidden bg-card/);
  assert.match(inbox,/relative min-h-0 flex-1 overflow-hidden/);
  assert.match(inbox,/relative z-30 shrink-0 border-t border-border bg-card/);
  assert.match(inbox,/relative flex min-w-0 flex-wrap items-end rounded-xl/);
  assert.match(inbox,/min-h-12 max-h-\[132px\].*self-end resize-none overflow-y-auto/);
  assert.match(inbox,/field\.style\.height=Math\.min\(Math\.max\(field\.scrollHeight,48\),132\)/);
  assert.match(inbox,/observer\.observe\(box\)/);
});

test("Fila WhatsApp mantem o tempo original ao assumir/devolver e reinicia somente em novo ciclo",()=>{
  const migration=read("supabase/migrations-archive/20261119141000_union_whatsapp_preserve_queue_cycle.sql");
  const original=read("supabase/migrations-archive/20261021184500_union_whatsapp_queue_wait_times.sql");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(original,/queue_entered_at.*now\(\)/);
  assert.match(migration,/if new.status='in_att' then[\s\S]*?new.queue_entered_at:=old.queue_entered_at/);
  assert.match(migration,/when old.status='in_att' then coalesce\(old.queue_entered_at,now\(\)\)/);
  assert.match(migration,/else now\(\)[\s\S]*?end;/);
  assert.match(migration,/h.action='assume'/);
  assert.match(migration,/h.created_at>=p.opened_at/);
  assert.match(repository,/options.filter==="waiting" && !options.sortByRecent\?"queue_entered_at"/);
  assert.match(inbox,/waitingMinutes\(item.queue_entered_at\|\|item.created_at,clockNow\)/);
});

test("Marcadores de inicio/fim surgem no chat somente quando ha mais de um atendimento",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  assert.match(repository,/export async function listUnionWhatsAppProtocolMarkers/);
  assert.match(repository,/select\("id,protocol_number,opened_at,closed_at"\)/);
  assert.match(repository,/\.eq\("organization_id",organizationId\)\.eq\("channel_id",channelId\)/);
  assert.match(repository,/\.eq\("account_phone",accountPhone\)\.eq\("conversation_id",conversationId\)/);
  assert.match(inbox,/chatProtocolMarkers\.items\.length<2\|\|!timeline\.length/);
  assert.match(inbox,/if\(protocolFilter\|\|chatProtocolMarkers\?\.scope!==scope/);
  assert.match(inbox,/chatTimeline\.map\(\(entry,index\) =>/);
  assert.match(inbox,/chatDayKey\(chatTimeline\[index-1\]\.sentAt\)/);
  assert.match(inbox,/entry\.kind==="protocol_start" \|\| entry\.kind==="protocol_end"/);
  assert.match(inbox,/Atendimento \{entry\.kind==="protocol_start"\?"iniciado":"finalizado"\}/);
  assert.match(inbox,/role="note"/);
});

test("Atendimento finalizado nao volta para Aguardando sem primeira mensagem",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  // Histórico encerrado mostra o composer automaticamente sem gerar protocolo vazio.
  assert.doesNotMatch(inbox,/onClick=\{\(\) => void operate\("reopen"\)\}|startNewProtocol|draftingFinished/);
  assert.match(inbox,/canStartFinished \? renderConversationComposer\(true,true\)/);
  assert.match(inbox,/finishedSendGate\.current/);
  assert.match(inbox,/finishedSendRef\.current\?\.key!==key/);
  assert.match(repository,/linked_conversation_id:expectedClosedConversationId/);
  const composer=inbox.slice(inbox.indexOf("const renderConversationComposer="),inbox.indexOf("  if (!canView) return <div",inbox.indexOf("const renderConversationComposer=")));
  assert.match(composer,/const value=finished\?finishedFirstMessage:draft/);
  assert.match(composer,/if\(first\)\{if\(finished\)void sendFinishedFirstMessage\(\);else if\(!imageOptimizing&&!recording\)void sendNewConversationFirstMessage\(value,attachment\);\}else sendText\(\)/);
  assert.match(composer,/<form[\s\S]*?onSubmit=\{event => \{ event\.preventDefault\(\); submit\(\); \}\}/);
  assert.match(composer,/disabled=\{busy \|\| \(mediaEnabled && \(recording \|\| imageOptimizing\)\) \|\| \(!value\.trim\(\) && \(!mediaEnabled \|\| !attachment\)\)\}/);
  assert.match(inbox,/\(!finishedFirstMessage\.trim\(\) && !attachment\)\)return;/);
  assert.match(inbox,/if\(!selected \|\| selected\.status!=="finished"/);
  assert.match(inbox,/await startUnionWhatsAppWithFirstMessage\(/);
  assert.match(repository,/if\(!text\)throw new Error\("Digite a primeira mensagem antes de iniciar o atendimento\."/);
  // Além da UI, chamadas antigas da API devem ser rejeitadas antes de alterar o status.
  assert.match(edge,/if\(action==="reopen"\) \{\s*return json\(\{success:false,code:"first_message_required"/);
  assert.match(edge,/if\(!firstAttachment && \(typeof body\.first_message!=="string" \|\| !body\.first_message\.trim\(\)\)\)/);
});
import './whatsapp-unanswered-refresh.test.mjs';
import './whatsapp-counts-session.test.mjs';


test("OS and CRM share active additional registration contacts with scoped identities", async () => {
  const repo = read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const menu = read("src/features/whatsapp-channels/presentation/UnionWhatsAppCrmMenu.tsx");
  const inbox = read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const form = read("src/features/whatsapp-channels/presentation/CrmAdditionalContactDialog.tsx");
  const registrations = read("src/features/registrations/presentation/RegistrationContactsPage.tsx");
  const lookup = read("supabase/migrations-archive/20261124120000_union_whatsapp_registration_contact_lookup.sql");
  assert.match(edge, /recipients.push\(\{kind:"registered",field,entity_contact_id:contact.id/);
  assert.match(join, /\.eq\("legacy_customer_id",order.customer_id\)/);
  assert.match(join, /\.eq\("id",additionalId\)\.eq\("is_active",true\)/);
  assert.match(join, /registrations.contacts.view/);
  assert.match(modal, /entity_contact_id:recipient.entity_contact_id/);
  assert.match(repo, /entity_contact_id\?:string/);
  assert.match(menu, /Nova OS[\s\S]*?onNewContact[\s\S]*?Novo contato/);
  assert.match(inbox, /operateUnionWhatsAppInbox\(org,threadId,"customer_match",\{contact_owner_only:true\}\)/);
  assert.match(inbox, /onNewContact=\{hasPermission\("registrations.contacts.manage"\) && canAction\("create_contacts"\)/);
  assert.match(form, /<VerifiedWhatsAppPhoneInput/);
  assert.match(form, /"crm_contact_save"/);
  assert.match(edge, /admin.rpc\("union_whatsapp_create_registration_contact"/);
  assert.match(lookup, /insert into public.entity_contacts/);
  assert.match(lookup, /insert into public.union_whatsapp_contacts/);
  assert.match(lookup, /on conflict\(channel_id,account_phone,chat_jid\) do nothing/);
  assert.match(form, /queryKeys.registrations.contacts\(organizationId, owner.id\)/);
  assert.match(registrations, /<VerifiedWhatsAppPhoneInput verificationMode=\{editing \? "edit" : "create"\}/);
  assert.match(lookup, /additional_matches as/);
  assert.match(lookup, /ec.organization_id=p_organization and ec.is_active/);
  assert.match(lookup, /e.legacy_customer_id/);
  assert.match(lookup, /limit 2;/);
  for (const [name, code] of [["CrmAdditionalContactDialog", form], ["UnionWhatsAppCrmMenu", menu], ["UnionWhatsAppInboxPage", inbox], ["WhatsAppConversationModal", modal]]) {
    assert.ok((await transformWithEsbuild(code,name+".tsx",{loader:"tsx"})).code,name);
  }
});


test("Novo contato abre imediatamente e consulta somente o cadastro necessario", async () => {
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const dialog=read("src/features/whatsapp-channels/presentation/CrmAdditionalContactDialog.tsx");
  const verification=read("src/features/whatsapp-channels/presentation/WhatsAppNumberVerification.tsx");
  // Bound the assertion to this handler, irrespective of the next handler's name or async modifier.
  const match=inbox.match(/^  const openNewContactFromConversation=\(\)=>\{\r?\n([\s\S]*?)^  \};[ \t]*\r?$/m);
  assert.ok(match,"O handler de Novo contato deve existir e terminar antes das outras funções.");
  const open=match[1];
  assert.ok(open.length>0);
  assert.doesNotMatch(open,/\bawait\b|operateUnionWhatsAppInbox/);
  assert.ok(open.indexOf("setNewContact({owner:null")>=0);
  assert.ok(open.indexOf("setNewContact({owner:null")<open.indexOf("void resolveNewContactOwner"));
  assert.match(open,/contactOpenRef.current/);
  assert.match(inbox,/staleTime:30_000,gcTime:120_000,retry:false/);
  assert.match(inbox,/queryKey:contactOwnerKey\(org,threadId\)/);
  assert.match(inbox,/contactLaunch.current!==launch \|\| organizationRef.current!==org \|\| selectedIdRef.current!==threadId/);
  assert.match(inbox,/key=\{newContact.launch\}/);
  assert.match(dialog,/Boolean\(owner\) && !ownerLoading && !ownerError/);
  assert.match(dialog,/verificationEnabled=\{Boolean\(owner\) && !ownerLoading && !ownerError\}/);
  assert.match(verification,/const canVerify = verificationEnabled &&/);
  const ownerBranch=edge.slice(edge.indexOf("if(contactOwnerOnly){"),edge.indexOf("// These details are requested only after expanding"));
  assert.match(ownerBranch,/\.select\("id,name"\)/);
  assert.match(ownerBranch,/return json\(\{success:true,contact_owner:owner\|\|null,ambiguous:false\}\)/);
  assert.doesNotMatch(ownerBranch,/customer_equipments|customer_addresses|service_orders/);
  assert.match(edge,/if\(\(\(!contactOwnerOnly && !customerIdOnly\) \|\| matches.length===0\) && permissions.has\("orders.details.view"\)\)/);
  for(const [name,source] of [["UnionWhatsAppInboxPage",inbox],["CrmAdditionalContactDialog",dialog],["WhatsAppNumberVerification",verification]]) {
    assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code,name);
  }
});


test("Nova OS can minimize and detach without remounting the order controller",async()=>{
  const tab=read("src/features/orders/presentation/TabOrders.tsx");
  const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  const detached=read("src/features/orders/presentation/useDetachedOrderEditor.ts");
  assert.match(editor,/minimizable=\{!saving\}/);
  assert.match(editor,/<AdminButton[^>]*aria-label="Destacar janela"[^>]*className="admin-desktop-window-control hidden md:inline-flex"[^>]*>[\s\S]*?Destacar janela<\/AdminButton>/);
  assert.match(editor,/ariaLabel="Reintegrar janela"/);
  assert.match(tab,/createPortal\(<PortalContainerProvider/);
  assert.match(tab,/customerLookupScope\.current\.open && !customerLookupScope\.current\.customerId/);
  assert.match(detached,/popup\.opener=null/);
  assert.match(detached,/if\(unavailable\)setDetached/);
  assert.doesNotMatch(detached,/supabase|fetch\(/);
  assert.match(edge,/if\(customerIdOnly\) return json\(\{success:true,matched_customer_id:customerId,ambiguous:false\}\)/);
  for(const file of ["dialog","popover","select","dropdown-menu"]){
    const primitive=read("src/shared/ui/primitives/"+file+".tsx");
    assert.match(primitive,/usePortalContainer\(\)/);
  }
  for(const [name,source] of [["TabOrders.tsx",tab],["OrderEditorPage.tsx",editor],["useDetachedOrderEditor.ts",detached]]){
    assert.ok((await transformWithEsbuild(source,name,{loader:name.endsWith(".tsx")?"tsx":"ts"})).code);
  }
});


test("Nova OS destacada reutiliza a mesma janela ao trocar de atendimento",async()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const tab=read("src/features/orders/presentation/TabOrders.tsx");
  const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  assert.match(inbox,/const detachedNewOrder=useDetachedOrderEditor\(\)/);
  assert.match(inbox,/embeddedDetachedEditor=\{detachedNewOrder\}/);
  assert.match(inbox,/embeddedSwitchGuardRef=\{embeddedSwitchGuardRef\}/);
  assert.match(inbox,/newOrder\.conversationId===threadId\)\{detached\.popup\.focus\(\);return;\}/);
  assert.match(inbox,/if\(!embeddedSwitchGuardRef\.current\?\.\(\)\)/);
  assert.match(inbox,/organizationId:org,conversationId:threadId/);
  assert.match(inbox,/<EmbeddedNewOrder key=\{newOrder\.key\}/);
  assert.match(tab,/embeddedDetachedEditor \?\? localDetachedEditor/);
  assert.match(tab,/saving \|\| routedSaveInFlight\.current \|\| formState\.pendingCreatedOrderId/);
  assert.match(tab,/queueGateOpen \|\| form\.queue_reservation_id/);
  assert.match(tab,/!hasDraft \|\| window\.confirm/);
  assert.match(editor,/onChangeCapture=\{onDraftInteraction\}/);
  for(const [name,source] of [["TabOrders.tsx",tab],["OrderEditorPage.tsx",editor],["UnionWhatsAppInboxPage.tsx",inbox]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code);
});


test("SAC importado: texto com coordenadas vazias não é localização e anexos mantêm seu tipo", async () => {
  const source=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const start=source.indexOf("function mapHistoricalMessage(");
  const end=source.indexOf("// A manager may expose",start);
  assert.ok(start>=0&&end>start);
  const result=await transformWithEsbuild("export "+source.slice(start,end),"historical-map.ts",{loader:"ts",format:"esm",target:"es2022"});
  const {mapHistoricalMessage}=await import("data:text/javascript;base64,"+Buffer.from(result.code).toString("base64"));
  const base={id:"message-1",read_only:true,body_text:"Oi",direction:"incoming",protocol_id:"original-protocol",sent_at:"2020-06-22T19:09:13Z",attachments:[]};
  const map=row=>mapHistoricalMessage({...base,...row},"org","conversation","channel","account");
  for(const location of [null,{}, {latitude:"",longitude:""}, {latitude:null,longitude:null}, {latitude:false,longitude:false}, {latitude:0,longitude:0}, {latitude:"0",longitude:"0"}]){
    const m=map({location});
    assert.equal(m.message_type,"text");
    assert.equal(m.body_text,"Oi");
    assert.equal(m.sent_at,base.sent_at);
    assert.equal(m.protocol_id,base.protocol_id);
  }
  assert.equal(map({location:{latitude:-10.9,longitude:-37.07}}).message_type,"location");
  assert.equal(map({location:{latitude:0,longitude:0},message_type:"location"}).message_type,"location");
  for(const [mime,kind,expected] of [["image/jpeg","unknown","image"],["audio/mpeg","unknown","audio"],["video/mp4","unknown","video"],["application/pdf","unknown","file"],["image/webp","sticker","sticker"]]){
    const m=map({attachments:[{id:"a".repeat(64),mime,kind,available:false}]});
    assert.equal(m.message_type,expected);
    assert.equal(m.historical_attachments[0].available,false);
  }
  assert.equal(map({id:"message-2"}).provider_message_id,"message-2");
  assert.equal(map({direction:"system"}).historical_system,true);
});

test("SAC importado: publicar vínculos não cria atendimento ativo nem duplica conversas",()=>{
  const history=read("supabase/functions/union-history-import/index.ts");
  const migration=read("supabase/migrations-archive/20261124220412_union_whatsapp_archive_conversation_anchor.sql");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const manager=read("src/features/whatsapp-channels/presentation/WhatsAppHistoryImports.tsx");
  const start=history.indexOf("if(openArchive){");
  const end=history.indexOf("const result=mediaTicket?",start);
  assert.ok(start>=0&&end>start);
  const publish=history.slice(start,end);
  assert.match(history,/has\("whatsapp.history_import.view"\)\|\|!has\("whatsapp.history_import.manage"\)/);
  assert.match(publish,/bridge\(\{action:"history_page",\.\.\.scope,kind:"messages",limit:1\}\)/);
  assert.match(publish,/status:"finished",history_archive_only:true,unread_count:0/);
  assert.match(publish,/onConflict:"channel_id,account_phone,chat_jid",ignoreDuplicates:true/);
  assert.doesNotMatch(publish,/from\("union_whatsapp_messages"\)|check_number|send_text/);
  assert.match(migration,/if tg_op='INSERT' and new.history_archive_only and new.status='finished' then\s+return new/);
  assert.match(migration,/history_archive_only=false/);
  assert.match(inbox,/await openBoundHistoricalConversation\(org,contact.id,channel,account\)/);
  assert.match(inbox,/onClick=\{\(\)=>void viewProtocols\(\)\}/);
  assert.match(manager,/for\(const entry of entries\)/);
  assert.match(manager,/Disponibilizar conversas vinculadas/);
});


test("Históricos geral e de protocolos paginam cinco registros e consultam arquivos antes de abrir conversa",()=>{
  const general=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactHistory.tsx");
  const protocols=read("src/features/whatsapp-channels/presentation/UnionWhatsAppProtocolHistory.tsx");
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(general,/const GENERAL_PAGE_SIZE=5/);
  assert.match(repo,/const PROTOCOL_PAGE_SIZE=5/);
  assert.match(general,/\(conversation\|\|contactOnly\)&&<div role="tablist"/);
  assert.match(repo,/action:"history_page",contact_only:true,kind:"protocols"/);
  assert.match(general,/safe\.slice\(page\*GENERAL_PAGE_SIZE,needed\)/);
  assert.match(general,/Date\.parse\(row\.at\)>cutoff/);
  assert.match(protocols,/listContactOnlyHistoricalMessages\(scope\.organizationId,scope\.contactId!,scope\.channelId!,scope\.accountPhone!,before,item\.id\)/);
  assert.match(protocols,/listUnionWhatsAppMessages\(scope\.organizationId,scope\.conversation\.id,scope\.conversation\.channel_id,scope\.conversation\.account_phone,item\.id,before\)/);
  assert.match(protocols,/in_att:"bg-emerald/);
  assert.match(protocols,/finished:"bg-blue/);
  assert.match(protocols,/Somente consulta/);
  assert.match(inbox,/protocols\.slice\(protocolsVisiblePage\*PROTOCOL_PAGE_SIZE/);
});


test("Contatos conciliados consultam mídia histórica sem publicar uma conversa",()=>{
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const info=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactDetails.tsx");
  const contacts=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactsDialog.tsx");
  const edge=read("supabase/functions/union-history-import/index.ts");
  const start=repo.indexOf("export async function listContactOnlyHistoricalSharedItems(");
  const end=repo.indexOf("export async function listUnionWhatsAppSharedItems(",start);
  assert.ok(start>=0&&end>start);
  const query=repo.slice(start,end);
  assert.match(query,/action:"history_page",contact_only:true,kind:"shared",category/);
  assert.match(query,/limit:SHARED_PAGE_SIZE/);
  assert.match(query,/historical_scope:\{channel_id:channelId,account_phone:accountPhone,contact_only:true\}/);
  assert.doesNotMatch(query,/open_archive|check_number|send_text/);
  assert.match(info,/await listContactOnlyHistoricalSharedItems\(organizationId,archiveContact\.id,archiveContact\.channelId,archiveContact\.accountPhone,key,before\)/);
  assert.match(info,/getHistoricalWhatsAppMedia\(item,asset\.id\)/);
  assert.match(info,/Indisponível/);
  assert.match(contacts,/archiveContact=\{\{id:selected\.id,channelId,accountPhone,name:labelFor\(selected\)\}\}/);
  assert.match(contacts,/hasPermission\("whatsapp.history_import.view"\)&&hasPermission\("whatsapp.history_import.manage"\)/);
  assert.match(edge,/if\(!openArchive&&await threadExists\(\)\)/);
});


test("Conciliação automática do SAC mantém nomes válidos, ignora nomes genéricos e não mescla variantes",async()=>{
  const source=read("supabase/functions/union-history-import/index.ts");
  const helpers=source.slice(source.indexOf("function usableArchiveName"),source.indexOf("const key=(legacy"));
  const {code}=await transformWithEsbuild(helpers+"\nexport {usableArchiveName,archiveNameKey,archivePhoneVariants};","archive-name.ts",{loader:"ts",format:"esm",target:"es2022"});
  const {usableArchiveName,archiveNameKey,archivePhoneVariants}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  for(const name of ["CONTATO WHATSAPP","Contato WhatsApp 123","5579999999999","(79) 99999-9999","Cliente","Sem nome"])assert.equal(usableArchiveName(name),"");
  for(const name of ["João Silva","MECÂNICA 24H","Tela Philips","REJANE NETO - 083059"])assert.equal(usableArchiveName(name),name);
  assert.equal(archiveNameKey(" João "),archiveNameKey("JOAO"));
  assert.deepEqual(archivePhoneVariants("5579981234567"),["5579981234567","557981234567"]);
  const batch=source.slice(source.indexOf('if(b.action==="auto_reconcile"){'),source.indexOf('if(b.action==="create_contact"){'));
  assert.match(batch,/remaining\.slice\(0,5\)/);
  assert.match(batch,/alternateInPackage\|\|aliases\?\.length\|\|rows\.length>1/);
  assert.match(batch,/if\(!recovered\|\|\(savedName\?savedName!==recovered/);
  assert.match(batch,/if\(!usableArchiveName\(current\.display_name\)\)/);
  assert.match(batch,/distinct\.size===1/);
  assert.match(batch,/update\.eq\("updated_at",current\.updated_at\)/);
  assert.match(batch,/action:"bind_contact"/);
  assert.doesNotMatch(batch,/action:"open_archive"|check_number|send_text/);
  const ui=read("src/features/whatsapp-channels/presentation/WhatsAppHistoryImports.tsx");
  assert.match(ui,/job\.state==="completed"&&!automaticAttempted\.current\.has\(job\.id\)/);
  assert.match(ui,/action:"auto_reconcile",id,after/);
});

test("Nova OS e Pré-OS vinculam a conversa de origem após salvar, sem liberar vínculos manuais ao operador",async()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const block=edge.slice(edge.indexOf('if(action==="order_options" || action==="order_link" || action==="order_created_link")'),edge.indexOf('// Legacy clients receive'));
  assert.ok(block.includes('const fromCreation=action==="order_created_link"'));
  assert.ok(block.includes('fromCreation ? !permissions.has("orders.create") : !permissions.has("orders.details.view")'));
  assert.ok(block.includes('fromCreation && unlink'));
  assert.ok(block.includes('.eq("operation","insert").eq("actor_user_id",actorId)'));
  assert.ok(block.includes('.eq("entity_id",target)'));
  assert.ok(block.includes('intake.conversation_id!==thread.id'));
  assert.ok(block.includes('.select("conversation_id").eq("organization_id",org).eq("order_id",target)'));
  assert.match(edge,/"order_options","order_link","order_created_link","presence_subscribe"/);
  assert.ok(block.includes('.eq("organization_id",org).eq("id",target)'));
  assert.ok(block.includes('onConflict:"organization_id,service_order_id,conversation_id"'));
  assert.doesNotMatch(block,/\.update\(\{(?:phone|whatsapp):/);
  assert.ok(edge.includes('order_link:"link_orders"'));
  assert.ok(repo.includes('"order_created_link"'));
  assert.ok(inbox.includes('conversationId:prefill.conversationId||intakeContext.conversationId'));
  assert.ok(inbox.includes('const conversationId=newOrder.conversationId'));
  assert.ok(modal.includes('conversationId: state.status==="ready" ? state.conversationId : undefined'));
  for(const ui of [inbox,modal]){
    assert.ok(ui.includes('"order_created_link",{service_order_id:orderId}'));
    assert.ok(ui.includes('union:whatsapp-order-linked'));
    assert.ok(ui.includes('vínculo com a conversa ficou pendente'));
  }
  assert.ok(inbox.includes('crmRefreshId!==selectedId'));
  assert.ok(inbox.includes('delete next[conversationId]'));
  assert.ok(inbox.includes('setCrmRefreshId(conversationId)'));
  for(const [name,source] of [["inbox.tsx",inbox],["modal.tsx",modal],["repo.ts",repo],["edge.ts",edge]]){
    assert.ok((await transformWithEsbuild(source,name,{loader:name.endsWith(".tsx")?"tsx":"ts"})).code);
  }
});

test("vincular OS indica o mesmo número e vínculo existente sem adivinhar identidade ambígua",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const sql=read("supabase/migrations-archive/20261124120000_union_whatsapp_registration_contact_lookup.sql");
  assert.ok(edge.includes('const lookupRegisteredCustomer=async()=>'));
  assert.ok(edge.includes('Array.isArray(data)&&data.length===1 ? String(data[0].customer_id) : null'));
  assert.ok(edge.includes('same_registered_number:registeredCustomerId===order.customer_id'));
  assert.ok(edge.includes('already_linked:linkedIds.includes(order.id)'));
  assert.ok(inbox.includes('Mesmo número da OS'));
  assert.ok(inbox.includes('Já vinculada'));
  assert.ok(inbox.includes('disabled={savingOrder||order.already_linked||order.same_registered_number}'));
  assert.ok(sql.includes("^[1-9][0-9]9[6-9][0-9]{7}$"));
  assert.ok(sql.includes("^[1-9][0-9][6-9][0-9]{7}$"));
  assert.ok(sql.includes("where m.preference = (select min(preference) from matches)"));
  assert.ok(sql.includes("limit 2"));
});

test("anexo inicial só abre protocolo após confirmação e mantém escopo e histórico",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  assert.match(inbox,/const mediaEnabled=!first \|\| finished/);
  assert.match(inbox,/mediaEnabled && onPrepareOrderDocument/);
  assert.match(inbox,/first_media:true/);
  assert.match(inbox,/<WhatsAppAttachmentPreview file=\{attachment\}/);
  const first=edge.slice(edge.indexOf("const firstMedia="));
  assert.match(first,/thread.status==="finished"/);
  assert.match(first,/\(allowed\("start"\) \|\| contextualFirstMedia\) && canSend/);
  const prepare=first.slice(first.indexOf('if(action==="prepare_media")'),first.indexOf("const text=typeof body.text"));
  assert.doesNotMatch(prepare,/status:"in_att"|union_whatsapp_protocols/);
  assert.ok(first.indexOf("messageId=await signedBridge(")<first.indexOf("if(firstMedia){"));
  assert.match(first,/\.eq\("status","finished"\)/);
  assert.match(first,/protocol_id:firstProtocolId/);
  assert.match(first,/patch.protocol_id=firstProtocolId/);
});

test("prévia local do anexo usa miniatura e visualizador existente",()=>{
  const preview=read("src/features/whatsapp-channels/presentation/WhatsAppAttachmentPreview.tsx");
  const viewer=read("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(preview,/doc.getPage\(1\)/);
  assert.match(preview,/page.render\(/);
  assert.match(preview,/loadingTask.destroy\(\)/);
  assert.match(preview,/<img src=\{url\}/);
  assert.match(preview,/onClick=\{\(\)=>setOpen\(true\)\}/);
  assert.match(preview,/<UnionWhatsAppMediaViewer url=\{url\}/);
  assert.match(viewer,/<PdfInlineViewer source=\{effectivePdfSource\}/);
  assert.match(inbox,/setMediaPreview\(previewUrls.create\(prepared\)\)/);
  assert.doesNotMatch(preview,/supabase|operateUnionWhatsAppInbox/);
});


test("mini atendimentos formata as prévias e notificações com a mesma UI da conversa",()=>{
  const panel=read("src/features/whatsapp-channels/presentation/UnionWhatsAppFloatingPanel.tsx");
  assert.ok(panel.includes('<WhatsAppFormattedText text={item.last_message||"Conversa recebida"}/>'));
  assert.ok(panel.includes('<WhatsAppFormattedText text={alert.preview}/>'));
  assert.ok(panel.includes('[&>span]:!whitespace-nowrap'));
});

test("ações de atendimento preservam a aba e finalização retira a conversa de forma otimista",()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const action=inbox.slice(inbox.indexOf("  const operate = async"),inbox.indexOf("  // Visualizar ou digitar"));
  assert.doesNotMatch(action,/setFilter\(|setConversationPage\(/);
  assert.match(action,/await refresh\(true\)/);
  assert.match(action,/attendanceActionGate.current=true/);
  const optimistic=action.indexOf("setOptimisticFinish({id:conversationId");
  const request=action.indexOf("await operateUnionWhatsAppInbox");
  assert.ok(optimistic>=0&&optimistic<request);
  assert.match(action,/if\(action==="finish"&&!confirmed&&selectedIdRef.current===null\)/);
  assert.match(action,/setSelectedFallback\(original\)/);
  assert.match(action,/setOptimisticFinish\(null\)/);
  assert.match(inbox,/visibleBeforeFinish.filter\(item=>item.id!==optimisticFinish.id \|\| item.status==="finished"\)/);
  assert.doesNotMatch(inbox,/Finalizando atendimento\.\.\./);
});

test("Notas do Dia usa registros originais, datas e posição persistida sem duplicar conteúdo",async()=>{
 const ui=read("src/features/whatsapp-channels/presentation/AttendanceDailyNotes.tsx");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const schema=read("supabase/migrations-archive/20261208153844_crm_daily_notes_existing_records.sql");
 assert.match(inbox,/<AttendanceDailyNotes key=\{activeOrganizationId/);
 assert.match(ui,/type="date"/);
 assert.match(ui,/shiftDay\(day,-1\)/);
 assert.match(ui,/shiftDay\(day,1\)/);
 assert.match(ui,/\.eq\("pinned",true\)\.eq\("completed",false\)/);
 assert.match(ui,/onPointerUp=\{end\}/);
 assert.match(ui,/create_crm_daily_note_v1/);
 assert.match(schema,/insert into public.entity_records/);
 assert.match(schema,/insert into public.service_order_history_notes/);
 assert.match(schema,/case when v_entity_record is null and v_order_note is null then btrim\(p_content\) else null end/);
 assert.match(schema,/security invoker/);
 assert.match(schema,/enable row level security/);
 assert.match(schema,/owner_id=\(select auth.uid\(\)\)/);
 assert.ok((await transformWithEsbuild(ui,"AttendanceDailyNotes.tsx",{loader:"tsx"})).code);
});

test("gestores consultam notas de trabalho da equipe sem alterar os registros dos operadores",async()=>{
 const ui=read("src/features/whatsapp-channels/presentation/AttendanceDailyNotes.tsx");
 const schema=read("supabase/migrations-archive/20261208154517_crm_daily_notes_manager_read.sql");
 const settings=read("src/features/whatsapp-channels/presentation/WhatsAppOperationsSettings.tsx");
 const registration=read("src/features/registrations/presentation/RegistrationDetails.tsx");
 const dashboard=read("src/features/dashboard/presentation/DashboardAttendances.tsx");
 assert.match(schema,/create policy daily_notes_manager_read[\s\S]*?for select to authenticated/);
 assert.match(schema,/private.is_organization_member\(p_org\)/);
 assert.match(schema,/private.union_whatsapp_staff_role\(p_org\) in \('manager','both'\)/);
 assert.match(schema,/r.capability='view_all'/);
 assert.doesNotMatch(schema,/for update|for delete|grant update|grant delete/i);
 const team=ui.slice(ui.indexOf("function TeamDailyNotesDialog"));
 assert.match(ui,/can_view_team_daily_notes_v1/);
 assert.match(team,/eq\("note_date",day\)/);
 assert.match(team,/eq\("owner_id",author\)/);
 assert.match(team,/note.owner_id/);
 assert.doesNotMatch(team,/\.update\(|\.delete\(|\.insert\(/);
 assert.match(settings,/operatorId=\{person.id\}/);
 assert.match(registration,/notesAction=.*TeamDailyNotesButton/);
 assert.match(dashboard,/operatorId=\{o.id\}/);
 for(const [name,source] of Object.entries({ui,settings,registration,dashboard}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code.length>100);
});

test("Notas do Dia edita no próprio cartão e mantém agenda estável com scroll progressivo",async()=>{
 const ui=read("src/features/whatsapp-channels/presentation/AttendanceDailyNotes.tsx");
 const layout=read("src/shared/ui/admin/AdminLayout.tsx");
 const styles=read("src/styles/index.css");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 assert.match(ui,/field.current.focus\(\{preventScroll:true\}\)/);
 assert.match(ui,/onClick=\{edit.start\}/);
 assert.match(ui,/<InlineNoteField edit=\{edit\}/);
 assert.match(ui,/!bg-transparent.*!text-blue-700/);
 assert.match(ui,/!text-green-700/);
 assert.match(ui,/!text-red-700/);
 assert.match(ui,/className=\{NOTES_MODAL_CLASS\} bodyClassName=\{NOTES_BODY_CLASS\}/);
 assert.match(ui,/h-\[min\(38rem,calc\(100dvh-1.5rem\)\)\]/);
 assert.match(ui,/headerActions=\{managerAccess.data&&!editor/);
 assert.match(ui,/setTeam\(v=>!v\)/);
 assert.match(ui,/team&&managerAccess.data\?<TeamDailyNotesContent/);
 assert.match(ui,/useProgressiveItemsQuery<NotePage>/);
 assert.match(ui,/<AdminProgressiveTable/);
 assert.match(ui,/bg-gradient-to-b from-card to-transparent/);
 assert.match(ui,/bg-gradient-to-t from-card to-transparent/);
 assert.doesNotMatch(ui,/Carregando notas\.\.\./);
 assert.match(ui,/y:Math.max\(viewport.top,/);
 assert.match(ui,/visibility:hidden\?"hidden":"visible"/);
 assert.match(inbox,/data-attendance-notes-header="true"/);
 assert.match(layout,/coverShell && "admin-dialog-cover-shell"/);
 assert.match(styles,/\.admin-dialog-overlay\.admin-dialog-cover-shell\s*\{\s*top: 0 !important/);
 assert.ok((await transformWithEsbuild(ui,"AttendanceDailyNotes.tsx",{loader:"tsx"})).code.length>100);
});


test("Nomes confirmados não piscam ao expirar cache ou receber uma linha bruta do WhatsApp",async()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const start=inbox.indexOf("type CachedContactName=");
  const end=inbox.indexOf("const brazilNumberDigits",start);
  assert.ok(start>=0 && end>start);
  const {code}=await transformWithEsbuild(inbox.slice(start,end)+"\nexport {applyCachedContactName,storeConfirmedContactName};","contact-names.ts",{loader:"ts",format:"esm"});
  const {applyCachedContactName,storeConfirmedContactName}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  const cache=new Map();
  const raw={id:"thread",organization_id:"org",contact_name:"Perfil WhatsApp",unread_count:2};
  assert.equal(applyCachedContactName(raw,cache),raw);
  assert.equal(storeConfirmedContactName(cache,"org:thread","Cliente CRM",1,1000),true);
  cache.get("org:thread").expires=0;
  assert.deepEqual(applyCachedContactName(raw,cache),{...raw,contact_name:"Cliente CRM"});
  assert.equal(applyCachedContactName({...raw,organization_id:"other"},cache).contact_name,"Perfil WhatsApp");
  assert.equal(storeConfirmedContactName(cache,"org:thread","Nome atualizado",3,2000),true);
  assert.equal(storeConfirmedContactName(cache,"org:thread","Resposta antiga",2,3000),false);
  assert.equal(storeConfirmedContactName(cache,"org:thread","",4,3000),false);
  assert.equal(applyCachedContactName(raw,cache).contact_name,"Nome atualizado");
  assert.match(inbox,/const enriched=page.items.map\(item=>applyCachedContactName\(item,namesCache\)\)/);
  assert.match(inbox,/setConversations\(cached.items.map\(withCachedContactName\)\)/);
  assert.match(inbox,/setSelectedFallback\(row\?withCachedContactName\(row\):null\)/);
  assert.match(inbox,/offset\+=100/);
  assert.match(inbox,/!pendingNames.has\(key\)/);
  assert.match(inbox,/epoch!==contactNameEpochRef.current/);
  assert.match(inbox,/for\(const entry of contactNameCacheRef.current.values\(\)\)entry.expires=0/);
  assert.ok((await transformWithEsbuild(inbox,"UnionWhatsAppInboxPage.tsx",{loader:"tsx"})).code);
});


test("Nomes persistidos chegam na mesma consulta e apenas contatos sem nome são consultados",async()=>{
  const repo=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const sql=read("supabase/migrations-archive/20261209133000_union_whatsapp_persistent_names.sql");
  const start=repo.indexOf("type PersistedContactName=");
  const end=repo.indexOf("type FinishAttribution",start);
  assert.ok(start>=0 && end>start);
  const {code}=await transformWithEsbuild(repo.slice(start,end)+"\nexport {withPersistedContactName};","persisted-name.ts",{loader:"ts",format:"esm"});
  const {withPersistedContactName}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  const raw={id:"thread",contact_name:"Perfil WhatsApp"};
  const profile={name:"Perfil",source:"profile",audience:"inbox"};
  const crm={name:"Cliente CRM",source:"crm",audience:"crm"};
  assert.deepEqual(withPersistedContactName({...raw,resolved_names:[profile,crm]}),{id:"thread",contact_name:"Cliente CRM",contact_name_source:"crm"});
  assert.deepEqual(withPersistedContactName({...raw,resolved_names:[profile]}),{id:"thread",contact_name:"Perfil",contact_name_source:"profile"});
  assert.match(inbox,/return !item.contact_name_source &&/);
  assert.match(inbox,/selectedNameSource!=="phone"/);
  assert.match(sql,/enable row level security/);
  assert.match(sql,/private.has_effective_organization_permission\(c.organization_id,'customers.view'\)/);
  assert.match(sql,/where \(union_whatsapp_resolved_names.name,union_whatsapp_resolved_names.source\)/);
  assert.match(sql,/create trigger wa_resolved_customer_event/);
  assert.match(sql,/create trigger wa_resolved_contact_event/);
  assert.match(sql,/create trigger wa_resolved_conversation_event/);
  assert.ok((await transformWithEsbuild(inbox,"UnionWhatsAppInboxPage.tsx",{loader:"tsx"})).code);
});

test("número já cadastrado não gera vínculo documental redundante",()=>{
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const start=edge.indexOf("const sameRegisteredNumber=!unlink");
  const end=edge.indexOf("if(unlink){",start);
  const earlyReturn=edge.slice(start,end);
  assert.match(earlyReturn,/if\(sameRegisteredNumber\)\{\s*return json\(\{success:true,service_order_id:thread.service_order_id\|\|null,same_registered_number:true\}\)/);
  assert.doesNotMatch(earlyReturn,/\.upsert\(|\.update\(|\.delete\(/);
  assert.match(inbox,/if\(!detail.sameRegisteredNumber\)/);
  for(const ui of [inbox,modal]){
    assert.match(ui,/sameRegisteredNumber:result.same_registered_number/);
    assert.match(ui,/result.same_registered_number\?"OS criada com sucesso.":/);
  }
});

test("nova conversa da OS oferece documento, anexo e avatar sem abrir protocolo ao montar",()=>{
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const repository=read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
  const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
  const draft=modal.slice(modal.indexOf('source.kind!=="conversation" && !signatureLink && state.status==="empty"'),modal.indexOf('state.status === "empty" && state.canStart ? <WhatsAppDraftConversation'));
  assert.match(draft,/orderDocumentOptions=\{documentOptions\}/);
  assert.match(draft,/onPrepareOrderDocument=\{source.kind==="order"\?source.prepareDocument:undefined\}/);
  assert.match(draft,/avatarIdentity:/);
  assert.match(inbox,/const mediaEnabled=!first \|\| finished \|\| Boolean/);
  assert.match(inbox,/osDraft.onSend\(restricted\?"":value.trim\(\),attachment[,)]/);
  assert.match(inbox,/embeddedDraft && canSend && \(canAction\("start"\)/);
  const firstAttachment=repository.slice(repository.indexOf("export async function startUnionWhatsAppWithFirstAttachment"),repository.indexOf("export async function startUnionWhatsAppWithFirstMessage"));
  assert.ok(firstAttachment.indexOf("first_attachment:true")<firstAttachment.indexOf('"prepare_media"'));
  assert.ok(firstAttachment.indexOf("uploadToSignedUrl")<firstAttachment.indexOf('"send_media"'));
  assert.match(firstAttachment,/sent.provider_confirmed/);
  const anchor=edge.slice(edge.indexOf("if(firstAttachment){"),edge.indexOf("// Envio inicial confirmado"));
  assert.match(anchor,/status:"finished",assigned_to:actorId,history_archive_only:true/);
  assert.doesNotMatch(anchor,/status:"in_att"|union_whatsapp_protocols/);
});

test("modais WhatsApp abrem antes da consulta fiscal e contatos da OS seguem permissão de envio",()=>{
 const order=read("src/features/orders/presentation/OrderDetailsPage.tsx");
 const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
 const open=order.slice(order.indexOf("const openOrderWhatsApp ="),order.indexOf("const openSolutionRecords"));
 assert.doesNotMatch(open,/await loadWhatsAppDocumentOptions/);
 assert.match(open,/loadDocumentOptions:loadWhatsAppDocumentOptions/);
 assert.match(modal,/void documentLoader\(\).then/);
 assert.match(inbox,/orderDocumentsLoading &&/);
 assert.match(inbox,/!embedded && !compactSignatureControls && canAction\("manage_contacts"\)/);
 const recipients=edge.slice(edge.indexOf('if(action==="order_recipients"){'),edge.indexOf('if(action==="os_join" || action==="contact_join")'));
 assert.match(recipients,/canSend && permissions.has\("whatsapp.inbox.send"\)/);
 const join=edge.slice(edge.indexOf('if(action==="os_join" || action==="contact_join")'),edge.indexOf('if(action==="start") {'));
 assert.match(join,/canSend && permissions.has\("whatsapp.inbox.send"\)/);
 assert.match(join,/\.eq\("entity_id",entity.id\)/);
 assert.match(join,/\.eq\("id",additionalId\)\.eq\("is_active",true\)/);
});


test("Imagens da OS compartilham o compositor, com visualização e envio explícito", async () => {
  const inbox = read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const gallery = read("src/features/whatsapp-channels/presentation/WhatsAppOrderImages.tsx");
  assert.equal((modal.match(/sourceOrderId=\{source.kind==="order"\?source.orderId:undefined\}/g)||[]).length,2);
  assert.match(inbox,/Enviar imagem da OS/);
  assert.match(inbox,/orderId=\{sourceOrderId\}/);
  assert.match(inbox,/await onChooseMedia\(file[,)]/);
  assert.match(inbox,/orderImageGate.current===gate&&organizationRef.current===org&&selectedIdRef.current===threadId&&accountRef.current===account/);
  assert.match(gallery,/aria-expanded=\{expanded===order.id\}/);
  assert.match(gallery,/onClick=\{\(\)=>setViewer\(image\)\}/);
  assert.match(gallery,/onClick=\{\(\)=>onPick\(image\)\}/);
  assert.match(gallery,/<UnionWhatsAppMediaViewer/);
  assert.match(gallery,/\.eq\("organization_id",org\)\.eq\("id",orderId\)/);
  assert.match(gallery,/createSignedUrls/);
  assert.match(gallery,/new File\(\[jpeg\],[\s\S]*?type:"image\/jpeg"/);
  assert.doesNotMatch(gallery,/send_media|send_text/);
  for (const source of ["service_order_media","service_order_situation_media","service_order_quote_photos","getOrderChecklist","listServiceOrderSolutionAttempts"]) assert.ok(gallery.includes(source));
  assert.ok((await transformWithEsbuild(gallery,"WhatsAppOrderImages.tsx",{loader:"tsx"})).code);
});


test("fotos da OS identificam conteúdo real mesmo sem MIME de imagem no storage",async()=>{
  const source=read("src/features/whatsapp-channels/domain/order-photo-mime.ts");
  const {code}=await transformWithEsbuild(source,"order-photo-mime.ts",{loader:"ts"});
  const {detectOrderPhotoMime}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  const webp=Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA","base64");
  assert.equal(detectOrderPhotoMime(webp),"image/webp");
  assert.equal(detectOrderPhotoMime(Uint8Array.of(0xff,0xd8,0xff,0xe0)),"image/jpeg");
  assert.equal(detectOrderPhotoMime(Uint8Array.of(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)),"image/png");
  assert.equal(detectOrderPhotoMime(Buffer.from("%PDF-1.7")) ,null);
  assert.equal(detectOrderPhotoMime(Buffer.from("<html>access denied</html>")),null);
  assert.equal(detectOrderPhotoMime(Buffer.from("RIFF0000WAVE")),null);
  const gallery=read("src/features/whatsapp-channels/presentation/WhatsAppOrderImages.tsx");
  assert.match(gallery,/detectOrderPhotoMime\(new Uint8Array\(await blob.slice\(0,128\).arrayBuffer\(\)\)\)/);
  assert.match(gallery,/await photo.decode\(\)/);
  assert.match(gallery,/ctx.rotate\(rotation\*Math.PI\/180\)/);
  assert.doesNotMatch(gallery,/!type.startsWith\("image\/"\)/);
  assert.ok((await transformWithEsbuild(gallery,"WhatsAppOrderImages.tsx",{loader:"tsx"})).code);
});


test("Atendimentos mostra loading imediato e preserva as conversas durante atualizações",()=>{
 const admin=read("src/app/Admin.tsx");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
 assert.match(admin,/activeTab === "tools" && route.resourceId === "union-whatsapp" \? <WhatsAppInboxLoading\/>/);
 const boot=inbox.slice(inbox.indexOf('{bootLoading && embedded'),inbox.indexOf('channelReady === false ?'));
 assert.match(boot,/embedded\s*\? <div[^>]+><LoadingState text="Carregando atendimentos\.\.\." delayMs=\{0\}/);
 assert.doesNotMatch(boot,/ConversationListSkeleton|animate-pulse/);
 assert.match(inbox,/\(bootLoading \|\| conversationPageLoading\) && visible.length===0 \?\s*<ConversationListSkeleton count=\{12\}\/>/);
 assert.match(inbox,/visible.length>0 && conversationPageLoading && <ConversationListSkeleton count=\{3\} more\/>/);
 assert.match(inbox,/timeline.length===0\s*\? <LoadingState text="Carregando mensagens\.\.\." delayMs=\{0\}/);
 assert.match(modal,/<LoadingState text=\{state.message \|\| "Consultando números\.\.\."\} delayMs=\{0\}/);
 assert.match(modal,/<LoadingState text="Carregando atendimento\.\.\." delayMs=\{0\}/);
});


test("modal externo fecha após finalizar ou devolver à fila, sem exibir seleção vazia",async()=>{
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
 const action=inbox.slice(inbox.indexOf("  const operate = async"),inbox.indexOf("  // Visualizar ou digitar"));
 assert.match(action,/const closeEmbeddedOnSuccess=embedded && \(action==="finish" \|\| action==="return_queue"\)/);
 assert.match(action,/if\(action==="finish" && !closeEmbeddedOnSuccess\)\{[\s\S]*?setSelectedId\(null\)/);
 assert.ok(action.indexOf("await operateUnionWhatsAppInbox")<action.indexOf("if(closeEmbeddedOnSuccess)"));
 assert.match(action,/confirmed=true;[\s\S]*?if \(!sameScope\(\)\) return;[\s\S]*?if\(closeEmbeddedOnSuccess\)\{[\s\S]*?if\(attendanceViewMountedRef.current && selectedIdRef.current===conversationId\)onBack\(\);\s*return;/);
 assert.ok(action.indexOf("if(closeEmbeddedOnSuccess)")<action.indexOf('if (action !== "assume"'));
 assert.doesNotMatch(action.slice(action.indexOf("} catch (reason)")),/onBack\(\)/);
 assert.match(inbox,/attendanceViewMountedRef.current=false/);
 assert.equal((modal.match(/onBack=\{onClose\}/g)||[]).length,2);
 assert.match(action,/await refresh\(true\)/);
 assert.ok((await transformWithEsbuild(inbox,"UnionWhatsAppInboxPage.tsx",{loader:"tsx"})).code);
});


test("rascunhos de novos clientes mostram a foto confirmada sem criar protocolo ao abrir", async()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const compact=read("src/features/whatsapp-channels/presentation/WhatsAppDraftConversation.tsx");
  const effect=inbox.slice(inbox.indexOf("const embeddedDraftPhone="),inbox.indexOf("// Only the OS modal supplies this draft"));
  assert.match(effect,/readyAccount===accountIdentity/);
  assert.match(effect,/JSON.stringify\(\[activeOrganizationId,activeChannelPhone,embeddedDraftPhone\]\)/);
  assert.match(effect,/"check_number",\{phone:embeddedDraftPhone,shortcut_token:shortcutToken\}/);
  assert.match(effect,/if\(!cancelled\)setEmbeddedAvatar/);
  assert.match(effect,/embeddedAvatar\?\.scope===embeddedAvatarScope/);
  assert.doesNotMatch(effect,/startUnionWhatsApp|send_text|send_media/);
  assert.match(inbox,/src=\{resolvedEmbeddedAvatar\?\.url\}/);
  assert.match(compact,/"check_number",\{phone,shortcut_token:shortcutToken\}/);
  assert.match(compact,/avatar\?\.scope===avatarScope && activeOrganizationId===organizationId/);
  for(const [name,source] of [["inbox",inbox],["compact",compact]])
    assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});

test("Atendimentos ocupa a área do CRM e mantém o botão voltar à esquerda",async()=>{
 const inbox=readFileSync("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx","utf8");
 const fallback=readFileSync("src/features/whatsapp-channels/presentation/WhatsAppInboxLoading.tsx","utf8");
 const {transform}=await import("esbuild");
 assert.match(inbox,/AdminIconButton ariaLabel="Voltar" onClick=\{onBack\}/);
 assert.ok(inbox.indexOf('ariaLabel="Voltar" onClick={onBack}')<inbox.indexOf('>Atendimentos</h1>'));
 for(const source of [inbox,fallback]){
  assert.match(source,/flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden/);
  assert.match(source,/min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl/);
  assert.doesNotMatch(source,/100dvh-190px/);
  assert.ok((await transform(source,{loader:"tsx"})).code);
 }
 assert.match(inbox,/conversationListRef\} onScroll=\{onConversationListScroll\} className="h-full min-h-0 overflow-y-auto overscroll-contain"/);
});

test("WhatsApp: menu de importação valida empresa, conversa, cliente e OS; barra CRM não cobre o contato",async()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const media=read("src/features/whatsapp-channels/presentation/WhatsAppImportOrderMedia.tsx");
  const styles=read("src/styles/index.css");
  assert.match(inbox,/!contactDetailsOpen && !compactSignatureControls && hasPermission\("customers.view"\) && <UnionWhatsAppCrmMenu/);
  assert.match(inbox,/setCrmDetailsOpen\(false\);setContactDetailsOpen\(true\)/);
  assert.match(media,/message\.direction==="incoming"&&!message\.read_only/);
  assert.match(media,/message\.organization_id===organizationId&&message\.conversation_id===conversationId/);
  assert.match(media,/match\.customer\.id!==current\.customer_id/);
  assert.match(media,/order\.id!==sourceOrderId/);
  assert.match(media,/await assertFileContentMatches\(file\)/);
  assert.match(media,/attachOrderSituationDocument\(/);
  assert.match(media,/insertServiceOrderMedia\(/);
  assert.match(media,/<PopoverTrigger asChild>/);
  assert.match(styles,/@media \(max-width: 1023px\), \(pointer: coarse\)\s*\{\s*\.admin-desktop-window-control \{ display: none !important;/);
  assert.match(inbox,/navigator\.geolocation\.getCurrentPosition/);
  assert.match(inbox,/context="whatsapp" standalonePhotos/);
  assert.ok((await transformWithEsbuild(media,"WhatsAppImportOrderMedia.tsx",{loader:"tsx"})).code);
});


test("modal mantém título durante consultas e só revela participação com o histórico inicial", async()=>{
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(modal, /title="Atendimento WhatsApp"/);
  assert.doesNotMatch(modal, /title=\{<span className="sr-only">Atendimento WhatsApp/);
  assert.match(modal, /const conversationVisible = state.status === "ready" && embeddedReadiness === "conversation"/);
  assert.match(modal, /conversationVisible && state.participating && <div role="status"/);
  assert.match(modal, /hideHeader=\{compactWindow && conversationVisible && !signatureLink\}/);
  assert.match(modal, /setEmbeddedReady\("loading"\)/);
  assert.match(inbox, /if\(channelReady===false\)\{onEmbeddedReady\("fallback"\);return;\}/);
  assert.match(inbox, /if\(conversationOpeningError\)\{onEmbeddedReady\("fallback"\);return;\}/);
  assert.match(inbox, /if\(selected\?\.id===initialConversationId && !conversationOpening\)\s*onEmbeddedReady\("conversation"\)/);
  assert.ok((await transformWithEsbuild(modal,"WhatsAppConversationModal.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(inbox,"UnionWhatsAppInboxPage.tsx",{loader:"tsx"})).code);
});

test("Usar celular fica visível na barra, preservando bloqueio e destino da conversa",async()=>{
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const hook=read("src/features/whatsapp-channels/presentation/useCompactWhatsAppLayout.ts");
 assert.match(hook,/max-width: 1023px\), \(pointer: coarse\)/);
 assert.match(hook,/useSyncExternalStore\(subscribe, snapshot/);
 assert.match(modal,/minimizable=\{!compactWindow\}/);
 const composer=inbox.slice(inbox.indexOf("  const renderConversationComposer="),inbox.indexOf("  const renderConversationComposer=")+30000);
 assert.match(composer,/mobileAvailable && selectedMessageScope && <DeviceCaptureBridge/);
 assert.ok(composer.indexOf('<DeviceCaptureBridge')<composer.indexOf('aria-label="Mais opções da conversa"'));
 assert.match(composer,/capture="environment" className="hidden" aria-label="Tirar foto para a conversa"/);
 assert.match(composer,/capture="environment" className="hidden" aria-label="Gravar vídeo para a conversa"/);
 assert.match(composer,/key=\{selectedMessageScope\}/);
 assert.match(composer,/selectedMessageScopeRef.current!==selectedMessageScope/);
 assert.doesNotMatch(composer,/mobileWhatsApp:selected.id|QRCodeSVG/);
 assert.match(composer,/if\(restricted \|\| !navigator.geolocation \|\| busy\)return;/);
 assert.match(composer,/const mobileAvailable=Boolean\(!compactConversation && !restricted &&/);
 assert.match(composer,/const localCaptureAvailable=Boolean\(compactConversation && !restricted && mediaEnabled\)/);
 assert.match(composer,/restricted && !authorizedAttachment/);
 assert.match(composer,/onClick=\{insertLocation\}/);
 assert.ok((await transformWithEsbuild(inbox,"UnionWhatsAppInboxPage.tsx",{loader:"tsx"})).code);
});

test("WhatsApp usa captura temporária compartilhada, recebe mídias em fila e só aceita localização validada", async()=>{
 const bridge=read("src/features/orders/presentation/DeviceCaptureBridge.tsx");
 const mobile=read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
 const edge=read("supabase/functions/device-capture/index.ts");
 const gateway=read("src/features/orders/infrastructure/device-capture.gateway.ts");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const migration=read("supabase/migrations/20270102130000_whatsapp_mobile_capture_context.sql");
 assert.match(bridge,/createDeviceCaptureSession\(activeOrganizationId/);
 assert.match(bridge,/captureUrl.*[\s\S]*\/captura\?session=/);
 assert.match(bridge,/<QRCodeSVG value=\{captureUrl\}/);
 assert.match(bridge,/disposeDeviceCaptureOwner\(owner\)/);
 assert.match(mobile,/result.capture_context === "whatsapp"/);
 assert.match(mobile,/sendDeviceCaptureLocation\(pairing.sessionId,pairing.token,position.coords.latitude,position.coords.longitude\)/);
 assert.match(mobile,/whatsappVideoRef.*capture="environment"/);
 assert.match(inbox,/mobileMediaQueue.find\(item=>item.scope===selectedMessageScope\)/);
 assert.match(inbox,/if\(!next \|\| attachment \|\| imageOptimizing/);
 assert.match(inbox,/setAttachment\(next.file\)/);
 assert.match(gateway,/whatsapp \? "whatsapp-image"/);
 assert.match(edge,/canCaptureWhatsApp[\s\S]*"whatsapp.inbox.send"/);
 assert.match(edge,/action === "send_location"\) !== \(session.capture_context === "whatsapp"\)/);
 assert.match(edge,/Math.abs\(latitude\)>90\|\|Math.abs\(longitude\)>180/);
 assert.match(edge,/session.capture_context==="whatsapp" && \(isVideo/);
 assert.match(migration,/'customer_request','whatsapp'/);
 for(const [source,name,loader] of [[bridge,"DeviceCaptureBridge.tsx","tsx"],[mobile,"MobileDeviceCapturePage.tsx","tsx"],[gateway,"device-capture.gateway.ts","ts"],[edge,"index.ts","ts"]]){
  assert.ok((await transformWithEsbuild(source,name,{loader})).code);
 }
});
