import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const base="src/features/fiscal/presentation/";
const read=name=>readFileSync(base+name,"utf8");
test("assistente fiscal usa dimensões fixas, conteúdo rolável e rodapé do CRM",async()=>{
 const wizard=read("FiscalEmissionWizard.tsx");
 assert.match(wizard,/Dados fiscais","Conferência","Emissão","Resultado/);
 assert.ok(wizard.includes("disableAnimation"));
 assert.ok(wizard.includes("overflow-y-auto"));
 assert.ok(wizard.includes("footer={footer}"));
 for(const name of ["FiscalEmissionWizard.tsx","FiscalTenantWorkspace.tsx","OrderFiscalPreviewButton.tsx","FiscalPage.tsx"]){
   assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
 }
});
test("preparação não transmite e emissão exige autorização independente",()=>{
 const source=read("FiscalTenantWorkspace.tsx");
 const nfse=source.slice(source.indexOf("export function PrepareLinkedNfse"),source.indexOf("type GoodsOperation="));
 const goods=source.slice(source.indexOf("export function PrepareProductionNfe"));
 assert.ok(nfse.includes('if(next.state==="draft"){setPhase("Validando rascunho")'));
 assert.ok(goods.includes('if(row.state==="draft"){setPhase("Validando rascunho")'));
 assert.ok(nfse.includes('["nfse_draft_issue","nfse_draft_process"].includes(action)&&!issueConfirm'));
 assert.ok(goods.includes('["goods_draft_issue","goods_draft_process"].includes(action)&&!issueConfirmed'));
 assert.ok(nfse.includes("setIssueConfirm(false)"));
 assert.ok(goods.includes("setIssueConfirmed(false)"));
 assert.ok(!source.includes("fastEmission"));
 const os=read("OrderFiscalPreviewButton.tsx");
 assert.ok(!os.includes('<Section title="Emissão fiscal">'));
 assert.ok(os.includes("footer={<div"));
 assert.ok(os.includes("Preparar / consultar nota de serviço"));
});

test("configuração fiscal compartilha ambiente e modelo em todas as seções",async()=>{
 const settings=read("FiscalTenantSettings.tsx"),preparation=read("FiscalIntegrationPanel.tsx");
 assert.match(settings,/headerActions=\{<AdminSelect ariaLabel="Ambiente fiscal"/);
 assert.match(settings,/key=\{organizationId\+"[:]"\+model\+"[:]"\+environment\}/);
 assert.match(settings,/FiscalPreparationPanel tenant organizationId=\{organizationId\} fiscalModel=\{model\} environment=\{environment\}/);
 assert.match(settings,/<CatalogLinks\b[^>]*\borganizationId=\{organizationId\} model=\{model\} environment=\{environment\}/);
 assert.match(settings,/<FiscalCatalogReadinessPanel\b[^>]*\borganizationId=\{organizationId\} model=\{model\} environment=\{environment\}/);
 assert.match(preparation,/const productionRead=environment===undefined\?production:environment===1/);
 assert.match(settings,/disabled=\{writeBusy\}/);
 for(const name of ["FiscalTenantSettings.tsx","FiscalIntegrationPanel.tsx"])assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
});

test("manifestação de recebidas usa conferência explícita, histórico e lote limitado",async()=>{
 const page=read("FiscalPage.tsx"),dialog=read("FiscalManifestationDialog.tsx");
 assert.ok(page.includes('activeTab==="received"&&canManifest'));
 assert.ok(page.includes("Manifestar selecionadas"));
 assert.ok(page.includes("ManifestationBadge"));
 assert.ok(dialog.includes('"manifestation_preview"'));
 assert.ok(dialog.includes('"manifestation_send"'));
 assert.ok(dialog.includes("confirm:true,attest:true"));
 assert.ok(dialog.includes("targets.length<=10"));
 assert.ok(dialog.includes('submitted_unverified:"Enviada, aguardando confirmação"'));
 assert.ok((await transformWithEsbuild(dialog,"FiscalManifestationDialog.tsx",{loader:"tsx"})).code.length>0);
});

test("emissão principal abre avulsa diretamente e homologação fica nas configurações",async()=>{
 const page=read("FiscalPage.tsx"),settings=read("FiscalTenantSettings.tsx"),panel=read("NfeHomologationPanel.tsx");
 assert.ok(page.includes('actions={status.isSuccess&&canStandalone&&<AdminButton onClick={()=>setStandaloneOpen(true)}'));
 assert.ok(page.includes("{standaloneOpen&&canStandalone&&<StandaloneFiscalWizard"));
 assert.ok(!page.includes("Origem da emissão"));
 assert.ok(!page.includes("<NfeHomologationPanel"));
 assert.ok(page.includes("<PendingOrders organizationId={organizationId}"));
 assert.ok(page.includes("<PrepareProductionNfe organizationId={organizationId} draft={selectedSale}"));
 assert.ok(settings.includes('environment===2&&model==="55"&&hasPermission("fiscal.homologation.issue")'));
 assert.ok(settings.includes("<NfeHomologationPanel tenant organizationId={organizationId}"));
 assert.ok(panel.includes("onWriteBusyChange?.(true)"));
 assert.ok(panel.includes("onWriteBusyChange?.(false)"));
 for(const name of ["FiscalPage.tsx","FiscalTenantSettings.tsx","NfeHomologationPanel.tsx"])assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
});

test("menu de manifestação usa gatilho nativo, camada elevada e não bloqueia rolagem; seleção só aparece quando utilizável",async()=>{
 const page=read("FiscalPage.tsx"),dialog=read("FiscalManifestationDialog.tsx");
 assert.ok(dialog.includes('<DropdownMenu modal={false}><DropdownMenuTrigger asChild><button'));
 assert.ok(dialog.includes('className="z-[300] min-w-[240px]"'));
 assert.ok(dialog.includes('Histórico de manifestações'));
 assert.ok(dialog.includes('disabled={!configured||!canManifestKind(target.history,opt.value)}'));
 assert.ok(page.includes('const showManifestationSelection=showManifestation&&manifestationConfigured&&documents.data?.manifestationAvailable===true&&availableManifestations.length>0'));
 assert.ok(page.includes('selectedCheck=(doc:DocumentRow)=>showManifestationSelection&&selectable(doc)?'));
 assert.match(page,/\{showManifestationSelection&&<th(?:\s[^>]*)?><input type="checkbox"/);
 assert.match(page,/aria-label="Selecionar até 10 NF-e desta página"/);
 assert.match(page,/disabled=\{!availableManifestations.length\}/);
 assert.match(page,/availableManifestations.slice\(0,10\).map\(x=>x.id\)/);
 assert.match(page,/\{showManifestationSelection&&<td(?:\s[^>]*)?>\{selectedCheck\(doc\)\}<\/td>\}/);
 for(const name of ["FiscalPage.tsx","FiscalManifestationDialog.tsx"])assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
});

test("configuração de manifestação exige credenciais próprias e distingue acesso de leitura de autorização fiscal",async()=>{
 const panel=read("FiscalIntegrationPanel.tsx");
 const admin=readFileSync("supabase/functions/fiscal-admin/index.ts","utf8");
 assert.ok(panel.includes("Domínio de integração"));
 assert.ok(panel.includes("Senha de serviço"));
 assert.ok(panel.includes("Não utilize o e-mail e a senha de acesso normal"));
 assert.ok(panel.includes("serviceDomain:domain.trim(),servicePassword:secret,serviceCredentialConfirmed:true"));
 assert.ok(panel.includes("não comprova autorização de manifestação"));
 assert.ok(admin.includes('if(body.serviceCredentialConfirmed!==true)return reply(400,{error:"MANIFESTATION_SERVICE_CONFIRMATION_REQUIRED"})'));
 assert.ok(admin.includes("manifestationAuthorizationVerified:false"));
 assert.ok((await transformWithEsbuild(panel,"FiscalIntegrationPanel.tsx",{loader:"tsx"})).code.length>0);
});

test("manifestação distingue ciência de confirmação e compartilha cores entre menu e tags",async()=>{
 const dialog=read("FiscalManifestationDialog.tsx");
 assert.match(dialog,/icon:Eye,tone:"progress"/);
 assert.match(dialog,/icon:CheckCircle2,tone:"success"/);
 assert.match(dialog,/icon:HelpCircle,tone:"warning"/);
 assert.match(dialog,/icon:XCircle,tone:"danger"/);
 assert.ok(dialog.includes("className={STATUS_TONE_CLASSES[opt.tone].text}"));
 assert.ok(dialog.includes('row.state==="authorized"?eventTone(row.manifestation)'));
 assert.ok(dialog.includes('row.state==="submitted_unverified"?"pending"'));
 assert.ok(dialog.includes('let label="Sem registro",tone:StatusTone="neutral"'));
 assert.ok(dialog.includes('row.state==="uncertain"||row.state==="captured_unverified"?"review"'));
 assert.ok((await transformWithEsbuild(dialog,"FiscalManifestationDialog.tsx",{loader:"tsx"})).code.length>0);
});

test("histórico de sincronização fiscal fica recolhido no popover do cabeçalho",async()=>{
 const page=read("FiscalPage.tsx");
 const popover=page.slice(page.indexOf("function FiscalSyncHealthPopover"),page.indexOf("export function FiscalPage"));
 assert.match(popover,/<PopoverTrigger asChild>/);
 assert.match(popover,/<PopoverContent align="end"/);
 assert.match(popover,/Última consulta/);
 assert.match(popover,/Última importação/);
 assert.match(popover,/row.status==="error"/);
 assert.match(page,/<FiscalSyncHealthPopover rows=\{status.data.data.captureHealth\} model=\{type\}/);
 assert.doesNotMatch(page,/aria-label="Estado da sincronização automática"/);
 assert.equal((page.match(/Última importação/g)||[]).length,1);
 assert.ok((await transformWithEsbuild(page,"FiscalPage.tsx",{loader:"tsx"})).code.length>0);
});

test("visão geral fiscal mostra indicadores operacionais e tabelas herdam tipografia compartilhada",async()=>{
 const page=read("FiscalPage.tsx");
 const workspace=read("FiscalTenantWorkspace.tsx");
 const overview=workspace.slice(workspace.indexOf("export function FiscalTenantDashboard"),workspace.indexOf("export function FiscalTenantDrafts"));
 const api=readFileSync("supabase/functions/fiscal-read/index.ts","utf8");
 for(const label of ["Notas emitidas","Notas recebidas","Outros documentos","Emissões pendentes","Pendentes de manifestação","Manifestações a conferir","Manifestações concluídas"])assert.ok(overview.includes(label),label);
 assert.doesNotMatch(overview,/Ambiente de emissão|A captura não garante|<h2[^>]*>Visão geral/);
 assert.match(overview,/fiscalWorkspaceCall<DashboardOverview>\("dashboard_overview"/);
 assert.match(overview,/fiscal_pending_queue[\s\S]*?status:"open"/);
 assert.match(overview,/value==null\?"—"/);
 assert.match(page,/onNavigate=\{\(next,model\)=>/);
 assert.doesNotMatch(page,/w-full border-collapse text-left text-xs/);
 assert.match(page,/text-emerald-600 dark:text-emerald-400">\{doc.document_total/);
 assert.match(page,/text-emerald-600 dark:text-emerald-400">\{Number\(doc.document_total\)/);
 assert.ok(page.indexOf("const modelLabel")<page.indexOf("function FiscalSyncHealthPopover"));
 assert.match(api,/body.action==="dashboard_overview"/);
 assert.match(api,/fiscal_unified_issued_documents/);
 assert.match(api,/manifestAllowed=permitted\("fiscal.homologation.events"\)&&permitted\("fiscal.settings.manage"\)/);
 assert.match(api,/if\(!complete\)return null/);
 assert.match(api,/\[210200,210220,210240\].includes\(row.manifestation\)&&row.state==="authorized"/);
 assert.match(api,/mergeManifestationHistory/);
 assert.match(api,/manifestOverview\(\).catch\(\(\)=>null\)/);
 for(const [name,source] of [["FiscalPage.tsx",page],["FiscalTenantWorkspace.tsx",workspace]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code);
});

test("nota de serviço sugere opções fiscais únicas e adiciona itens pelo último cabeçalho",async()=>{
 const standalone=read("StandaloneFiscalWizard.tsx");
 const linked=read("FiscalTenantWorkspace.tsx");
 const additional=read("FiscalAdditionalInformation.tsx");
 const review=read("FiscalReviewDetails.tsx");
 assert.match(standalone,/profileChoice\?\?\(uniqueProfiles.some\(p=>keyOf\(p\)===preferredKey\)\?preferredKey:uniqueProfiles.length===1/);
 assert.match(standalone,/seriesChoice\?\?\(available\?\.ready&&preferred\?\.series&&available.series.includes\(preferred.series\)/);
 assert.match(standalone,/setProfileKey\(v\);if\(model==="55"\)setItems/);
 const quickCustomerButton=standalone.match(/\{canCreateCustomer&&!customerId&&<AdminIconButton\b[\s\S]*?<\/AdminIconButton>\}/)?.[0]||"";
 assert.match(quickCustomerButton,/ariaLabel="Cadastrar tomador \/ destinatário"/);
 assert.match(quickCustomerButton,/onClick=\{\(\)=>setQuickCustomerOpen\(true\)\}/);
 assert.match(quickCustomerButton,/<Plus size=\{19\}\s*\/>/);
 assert.match(quickCustomerButton,/disabled=\{busy\}/);
 assert.match(standalone,/index===items.length-1&&<AdminIconButton/);
 assert.match(standalone,/prev.length<10\?\[\.\.\.prev,blankItem\(\)\]:prev/);
 assert.doesNotMatch(standalone,/> Adicionar item<\/AdminButton>/);
 assert.match(standalone,/<Section title="Informações complementares"><FiscalAdditionalInformation/);
 assert.match(linked,/unique.length===1/);
 assert.match(linked,/<Section title="Informações complementares"><FiscalAdditionalInformation showLabel=\{false\}/);
 assert.match(additional,/showLabel\?:boolean/);
 assert.match(review,/<Section title="Informações complementares">/);
 for(const name of ["StandaloneFiscalWizard.tsx","FiscalTenantWorkspace.tsx","FiscalAdditionalInformation.tsx","FiscalReviewDetails.tsx"])assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
});

test("avulsa keeps total in footer, actions aligned and fiscal text without repeated additional information",async()=>{
 const standalone=read("StandaloneFiscalWizard.tsx"),review=read("FiscalReviewDetails.tsx");
 const footer=standalone.slice(standalone.indexOf("footer={<div"),standalone.indexOf('<div className="space-y-4 text-sm">',standalone.indexOf("footer={<div")));
 const header=standalone.slice(standalone.indexOf("headerActions={!editingLocal"),standalone.indexOf("footer={<div"));
 assert.match(footer,/Valor total:/);
 assert.match(footer,/<Search size=\{16\}\/> Consultar/);
 assert.match(header,/variant="tertiary"[^>]*[\s\S]*?ariaLabel="Editar"[^>]*><FilePenLine size=\{16\}\/>/);
 assert.match(header,/variant="quaternary"[^>]*[\s\S]*?ariaLabel="Excluir"[^>]*><Trash2 size=\{16\}\/>/);
 assert.doesNotMatch(footer,/ariaLabel="Editar"|ariaLabel="Excluir"|Corrigir descrição<\/AdminButton>/);
 assert.match(standalone,/descriptionActions=\{[\s\S]*?ariaLabel="Corrigir descrição"/);
 assert.match(read("FiscalEmissionWizard.tsx"),/headerActions=\{headerActions\}/);
 assert.doesNotMatch(footer,/>Editar rascunho<|>Excluir rascunho<|>Consultar situação</);
 assert.doesNotMatch(standalone,/<Section title="Valor total">|<Section title="Discriminação fiscal">/);
 assert.match(standalone,/fiscalDescription=\{draft.model==="NFSE"\?op\?\.fiscalDescription:undefined\}/);
 assert.match(review,/sm:grid-cols-3/);
 assert.equal((review.match(/<Section title="Informações complementares">/g)||[]).length,1);
 assert.match(review,/<Section title="Discriminação fiscal" actions=\{descriptionActions\}>/);
 for(const name of ["StandaloneFiscalWizard.tsx","FiscalReviewDetails.tsx"])assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
});

test("fiscal authorizations have no nested card and the issue status sits in the section title",async()=>{
 const standalone=read("StandaloneFiscalWizard.tsx"),review=read("FiscalReviewDetails.tsx");
 assert.match(standalone,/>Emitir nota<\/AdminButton>/);
 assert.match(standalone,/Situação <FiscalOperationStatus state=\{op.state\}/);
 assert.match(standalone,/STATUS_TONE_CLASSES\[fiscalStatusTones\[state\]/);
 assert.doesNotMatch(standalone,/<p className="font-semibold">\{labels\[op.state\]/);
 const toggle=review.slice(review.indexOf("export function FiscalConfirmToggle"));
 assert.match(toggle,/return <FToggle checked=\{checked\}/);
 assert.doesNotMatch(toggle,/rounded-lg border/);
 assert.match(standalone,/disabled=\{busy\|\|!issueConfirm\} onClick=\{\(\)=>void run\("issue"\)\}/);
 for(const name of ["StandaloneFiscalWizard.tsx","FiscalReviewDetails.tsx"])assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
});

test("authorized standalone fiscal result uses status tag and standard cancellation and download actions",async()=>{
 const source=read("StandaloneFiscalWizard.tsx");
 assert.match(source,/authorized:"success"/);
 assert.match(source,/Situação <FiscalOperationStatus state=\{op.state\}/);
 assert.match(source,/variant=\{op.cancel_state\?"tertiary":"quaternary"\}/);
 assert.match(source,/<Ban size=\{16\}\/>\} \{op.cancel_state\?"Consultar cancelamento":"Cancelar nota"\}/);
 assert.match(source,/download\("pdf"\)\}><FileText size=\{16\}\/> Baixar PDF/);
 assert.match(source,/download\("authorized"\)\}><CodeXml size=\{16\}\/> Baixar XML/);
 assert.ok((await transformWithEsbuild(source,"StandaloneFiscalWizard.tsx",{loader:"tsx"})).code.length>0);
});
