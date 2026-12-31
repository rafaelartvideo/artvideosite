import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';

for (const file of ['UnionPbxToolPage', 'UnionPbxExtensionsPage', 'UnionPbxQueuesPage', 'UnionPbxInboundPage', 'UnionPbxAgentPanel', 'PbxManualRecoveryPanel', 'PbxInfrastructureDialog', 'PbxInitialSetupAssistant', 'PbxCentralActivationDialog']) {
  test(`${file} usa botões compartilhados e tema do CRM`, async () => {
    const path = `src/features/telephony/presentation/${file}.tsx`;
    const source = readFileSync(path, 'utf8');
    assert.ok(source.includes('AdminButton'));
    if (file !== 'UnionPbxToolPage') assert.doesNotMatch(source, /<button\b/);
    else assert.match(source, /aria-label=\{`Tecla \$\{digit\}`\}/);
    assert.doesNotMatch(source, /#0057e7|#0057E7/);
    assert.ok((await transformWithEsbuild(source, path, { loader: 'tsx' })).code.length > 100);
  });
}
for (const file of ['UnionPbxExtensionsPage', 'UnionPbxQueuesPage', 'UnionPbxInboundPage', 'PbxManualRecoveryPanel', 'UnionPbxQueueLiveStatus']) {
  test(`${file} limita consultas e cancela resultados na saída da empresa`, () => {
    const source = readFileSync(`src/features/telephony/presentation/${file}.tsx`, 'utf8');
    assert.ok(source.includes('pbxRequest('));
    assert.ok(source.includes('AbortController'));
    assert.ok(source.includes('.abortSignal('));
  });
}
test('estado da central consulta pelo hook limitado e cancela resultados na saída da empresa', () => {
  const panel = readFileSync('src/features/telephony/presentation/UnionPbxAgentPanel.tsx', 'utf8');
  const hook = readFileSync('src/features/telephony/application/use-central-progress.ts', 'utf8');
  const repository = readFileSync('src/features/telephony/application/pbx-central.ts', 'utf8');
  assert.ok(panel.includes('useCentralProgress(organizationId)'));
  assert.ok(hook.includes('AbortController') && hook.includes('controller.abort()') && hook.includes('clearTimeout'));
  assert.ok(repository.includes('pbxRequest(') && repository.includes('.abortSignal('));
});
test('planejamento de entrada não apresenta como atual um destino fixo antigo', () => {
  const source = readFileSync('src/features/telephony/presentation/UnionPbxInboundPage.tsx', 'utf8');
  assert.doesNotMatch(source, /Roteamento identificado no Asterisk|com ligação direta para/);
  assert.ok(source.includes('AdminSelect'));
  assert.ok(source.includes('AdminWorkspaceSkeleton'));
});

test('PABX usa console do operador e modais protegidos mantendo a chamada', async () => {
  const navPath = 'src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx';
  const nav = readFileSync(navPath, 'utf8');
  const pagePath = 'src/features/telephony/presentation/UnionPbxToolPage.tsx';
  const page = readFileSync(pagePath, 'utf8');
  const adminPath = 'src/app/Admin.tsx';
  const admin = readFileSync(adminPath, 'utf8');
  assert.match(nav, /AdminSubsectionTabs<WorkspaceMode>/);
  assert.match(nav, /Subseções da central de chamadas/);
  assert.match(nav, /role="group" aria-label="Ações do PABX"/);
  assert.match(nav, /<AdminButton variant="secondary" size="sm" aria-label="Dispositivos e testes de áudio"/);
  assert.match(nav, /<AdminButton variant="secondary" size="sm" title="Configurações gerais do módulo"/);
  assert.match(nav, /<AdminButton variant="secondary" size="sm" onClick=\{onBack\}/);
  assert.doesNotMatch(nav, /trailing=\{|ADMIN_SUBSECTION_TAB_CLASS/);
  assert.match(nav, /xl:grid-cols-\[minmax\(320px,390px\)_minmax\(0,1fr\)\]/);
  assert.match(nav, /mb-3 flex min-w-0 items-center justify-between gap-2/);
  const connectionPath = 'src/features/telephony/presentation/PbxConnectionButton.tsx';
  const connection = readFileSync(connectionPath, 'utf8');
  assert.match(nav, /<PbxConnectionButton status=\{connectionStatus\} extension=\{extensionNumber\} checking=\{checkingConnection\}/);
  assert.match(connection, /inline-flex h-9 shrink-0 items-center justify-center gap-1\.5 whitespace-nowrap rounded-lg border/);
  assert.ok((await transformWithEsbuild(connection, connectionPath, { loader: 'tsx' })).code);
  assert.match(nav, /truncate text-xs text-muted-foreground" title=\{lineLabel\}/);
  assert.match(nav, /role="group" aria-label="Filtrar chamadas"/);
  assert.ok(nav.includes('className="relative min-w-[min(100%,220px)] flex-1"'));
  assert.match(nav, /border-b border-border\/60 px-1\.5 py-2/);
  assert.match(nav, /open=\{detailsOpen && isActive\}/);
  assert.ok(nav.includes('"Detalhes do contato"}')); 
  assert.ok(nav.includes("Gravações do contato"));
  assert.doesNotMatch(nav, /aria-label="Detalhes da seleção"/);
  assert.doesNotMatch(nav, /Navegação do operador|<PageHeader/);
  for (const item of ['"chamadas"', '"contatos"', '"historico"', '"gravacoes"', '"fluxos"', '"troncos"', '"entrada"']) {
    assert.ok(nav.includes(item), item);
  }
  assert.doesNotMatch(nav, /id: "filas" as const|id: "ramais" as const/);
  assert.match(nav, /aria-label="Configurações gerais do PABX"/);
  assert.match(nav, /aria-label="Dispositivos e testes de áudio"/);
  assert.match(nav, /const pageSize = 25/);
  assert.match(nav, /<AdminProgressiveViewport/);
  assert.match(nav, /<AdminProgressiveTable/);
  assert.match(nav, /recentHistoryQuery\.fetchNextPage/);
  assert.match(nav, /table: "pbx_call_logs", filter/);
  assert.doesNotMatch(nav, /Atualizar chamadas|setPageSize\(/);
  assert.match(nav, /canManage \?/);
  assert.match(nav, /canManageInbound \?/);
  assert.match(nav, /queryCallHistory/);
  assert.doesNotMatch(nav, /setPage\(/);
  assert.match(nav, /queryFn: async \(\{signal,pageParam\}\)/);
  assert.match(nav, /enabled: Boolean\(activeOrganizationId && isActive\)/);
  assert.match(admin, /canManagePbxTool && isPlatformOperatorOrganization/);
  assert.match(admin, /<AdminDialog[\s\S]*?title=\{\(\{/);
  assert.match(page, /<UnionPbxOperatorWorkspace/);
  assert.match(page, /aria-label="Teclado de discagem"/);
  assert.match(page, /internalDestinationReady/);
  assert.match(page, /registeredAndIdle/);
  assert.match(page, /const callInternal = \(\) => \{\s*if \(dialTarget === "900"\)/);
  assert.match(page, /onOutputPending=/);
  for (const [path, source] of [[navPath, nav], [pagePath, page], [adminPath, admin]]) {
    assert.ok((await transformWithEsbuild(source, path, { loader: 'tsx' })).code);
  }
});

test('filas em tabela com ações por linha, atendentes recolhíveis e confirmações do CRM', async()=>{
 const root='src/features/telephony/presentation/';
 const queues=readFileSync(root+'UnionPbxQueuesPage.tsx','utf8');
 const reception=readFileSync(root+'UnionPbxReceptionSettings.tsx','utf8');
 const confirm=readFileSync(root+'PbxActionConfirmation.tsx','utf8');
 assert.match(queues,/<PbxSection title="Filas"[\s\S]*?<table/);
 assert.match(queues,/<tr className="align-middle">[\s\S]*?Recepção[\s\S]*?Editar[\s\S]*?Excluir[\s\S]*?<\/tr>/);
 assert.match(queues,/variant="quaternary" aria-label="Excluir fila"/);
 assert.match(queues,/const monitoring=!wizard&&/,'o assistente inicial não mostra o acompanhamento ao vivo');
 assert.match(queues,/aria-expanded=\{expanded\}/);
 assert.match(queues,/compact hideMembers/);
 assert.match(queues,/!formOpen&&!receptionQueue/);
 assert.match(queues,/PbxSettingsFooter/);
 assert.match(reception,/PbxSettingsFooter/);
 assert.match(reception,/PbxActionConfirmation title="Salvar recepção"/);
 assert.match(confirm,/<AdminDialog/);
 assert.match(confirm,/footer=\{/);
 for(const [path,source] of [['UnionPbxQueuesPage.tsx',queues],['UnionPbxReceptionSettings.tsx',reception],['PbxActionConfirmation.tsx',confirm]]){
  assert.doesNotMatch(source,/window\.confirm\(/);
  assert.ok((await transformWithEsbuild(source,root+path,{loader:'tsx'})).code.length>100);
 }
});

 test("PABX mobile and tablet center submenu, actions and compact dialer",()=>{
  const nav=readFileSync("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx","utf8");
  const page=readFileSync("src/features/telephony/presentation/UnionPbxToolPage.tsx","utf8");
  assert.ok(nav.includes("max-xl:[&_[role=tablist]]:justify-center"));
  assert.ok(nav.includes('aria-label="Ações do PABX" className="flex w-full min-w-0 flex-wrap items-center justify-center'));
  assert.ok(nav.includes('aria-label="Discador" className="mx-auto w-full min-w-0 max-w-[760px]'));
  assert.ok(page.includes('isPageOpen?"h-12 sm:h-14 xl:h-[60px]":"h-[60px]"'));
  assert.ok(page.includes('isPageOpen?"!w-full min-h-11 sm:min-h-12":"!w-full"'));
 });


test('PABX sizes both cards to the CRM viewport rather than fixing the inner list height', async()=>{
 const root='src/features/telephony/presentation/';
 const nav=readFileSync(root+'UnionPbxOperatorWorkspace.tsx','utf8');
 const contacts=readFileSync(root+'PbxContactDirectory.tsx','utf8');
 const viewport=readFileSync('src/shared/ui/admin/AdminProgressiveViewport.tsx','utf8');
 assert.match(nav,/ref=\{cardGridRef\}[^>]*xl:h-\[var\(--pbx-card-height,65dvh\)\]/);
 assert.match(nav,/xl:grid-rows-\[minmax\(0,1fr\)\]/);
 assert.match(nav,/Painel de chamadas[^>]*overflow-hidden[^>]*xl:h-full/);
 for(const source of [nav,contacts])assert.match(source,/<AdminProgressiveViewport fill resetKey=/);
 assert.match(viewport,/fill\?"min-h-0 flex-1 "/);
 const path=root+'usePbxCardHeight.ts';
 const source=readFileSync(path,'utf8').replace(/^import[^\n]*\n/,'').replace('export function','function');
 const {code}=await transformWithEsbuild(source,path,{loader:'ts'});
 let height=900,top=180,scroll=0,stored='',resize,cleanup;
 const parent={getBoundingClientRect:()=>({top:90}),clientTop:0,get clientHeight(){return height-90;},get scrollTop(){return scroll;}};
 const grid={parentElement:parent,getClientRects:()=>[{}],getBoundingClientRect:()=>({top:top-scroll}),style:{getPropertyValue:()=>stored,setProperty:(_key,value)=>{stored=value;}}};
 const window={get innerHeight(){return height;},getComputedStyle:()=>({overflowY:'auto',paddingBottom:'24px'}),addEventListener:(_event,cb)=>{resize=cb;},removeEventListener(){}};
 new Function('useRef','useLayoutEffect','window','ResizeObserver',code+'\nusePbxCardHeight(true);')(()=>({current:grid}),cb=>{cleanup=cb();},window,undefined);
 assert.equal(stored,'696px');
 scroll=100;resize();assert.equal(stored,'696px');
 height=760;resize();assert.equal(stored,'556px');
 cleanup();
});


test('PABX table fills the same viewport while loading, empty or populated',async()=>{
 const base='src/features/telephony/presentation/';
 const nav=readFileSync(base+'UnionPbxOperatorWorkspace.tsx','utf8');
 const contacts=readFileSync(base+'PbxContactDirectory.tsx','utf8');
 const viewport=readFileSync('src/shared/ui/admin/AdminProgressiveViewport.tsx','utf8');
 const table=readFileSync('src/shared/ui/admin/AdminProgressiveTable.tsx','utf8');
 for(const source of [nav,contacts]){
  assert.match(source,/<AdminProgressiveViewport fill resetKey=[^>]*pending=\{loading\}/);
  assert.match(source,/<AdminProgressiveTable square fill/);
 }
 assert.match(contacts,/pending=\{loading\} pendingText="Consultando contatos\.\.\." pendingDelayMs=\{0\}/);
 assert.match(nav,/pending=\{loading\} pendingText="Consultando chamadas\.\.\."/);
 assert.match(nav,/pendingText="Consultando chamadas\.\.\." pendingDelayMs=\{0\}/);
 assert.match(nav,/const loading = recentHistoryQuery\.isPending && !recentHistoryQuery\.data/);
 assert.match(contacts,/agendaQuery\.isPending && !agendaQuery\.data/);
 assert.match(table,/fill\?"flex min-h-0 flex-1 items-center justify-center"/);
 assert.match(nav,/mb-2 min-h-4 shrink-0 text-xs tabular-nums/);
 assert.doesNotMatch(nav,/Carregando chamadas\.\.\.<\/p>/);
 assert.doesNotMatch(contacts,/if \(organizationId && active && agendaQuery\.isPending/);
 assert.ok(viewport.includes('flex min-h-full min-w-0 flex-col'));
 assert.ok(viewport.includes('(fade||pending)'));
 assert.ok(viewport.includes('absolute inset-x-px bottom-px'));
 assert.ok(table.includes('fill = false'));
 assert.ok(table.includes('relative flex min-w-0 flex-1 flex-col'));
 assert.ok(table.includes('flex flex-1 flex-col'));
 for(const [name,source] of [['nav',nav],['contacts',contacts],['viewport',viewport],['table',table]])await transformWithEsbuild(source,name+'.tsx',{loader:'tsx'});
});

test('ramais e grupos de saída ficam na mesma tela, e linhas e capacidade também',async()=>{
 const root='src/features/telephony/presentation/';
 const extensions=readFileSync(root+'UnionPbxExtensionsPage.tsx','utf8');
 assert.doesNotMatch(extensions,/AdminSubsectionTabs/);
 assert.match(extensions,/aria-label="Ramais cadastrados"[\s\S]*aria-label="Grupos de saída"/);
 const trunks=readFileSync(root+'UnionPbxUniversalTelephony.tsx','utf8');
 assert.doesNotMatch(trunks,/capacityView|id:'capacity'/);
 assert.match(trunks,/<UnionPbxSimpleTrunkSetup[\s\S]*<PbxSection title="Capacidade"><PbxCapacityEditor/);
 for(const name of ['UnionPbxFlowsPage','UnionPbxUniversalTelephony','UnionPbxSimpleTrunkSetup','PbxSettingsUi'])assert.ok((await transformWithEsbuild(readFileSync(root+name+'.tsx','utf8'),name+'.tsx',{loader:'tsx'})).code.length>100);
});
