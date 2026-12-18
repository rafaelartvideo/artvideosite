import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read=path=>readFileSync(path,"utf8");
test("indicadores financeiros usam filtros operacionais reais e rolagem progressiva",async()=>{
 const metric=read("src/features/finance/presentation/FinanceMetricDetailsDialog.tsx");
 const dialog=read("src/shared/ui/admin/AdminMetricDetailDialog.tsx");
 assert.match(metric,/useProgressiveItemsQuery\(/);
 assert.match(metric,/operationalStatus: status/);
 assert.match(metric,/value: "pending"/);
 assert.doesNotMatch(metric,/value: "(open|partial|overdue)"/);
 assert.match(dialog,/<AdminProgressiveTable/);
 assert.match(dialog,/Total do indicador/);
 for(const [name,source] of [["metric.tsx",metric],["dialog.tsx",dialog]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code);
});
test("baixa aguarda detalhe atualizado antes de retornar e extrato exibe conclusão",()=>{
 const hook=read("src/features/finance/application/useFinanceEntries.ts");
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 const view=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 const repo=read("src/features/finance/infrastructure/finance-movements.repository.ts");
 assert.match(hook,/await invalidateEntry\(draft.entry_id\)/);
 assert.match(entries,/await finance.settlementMutation.mutateAsync\(draft\);[\s\S]*?if \(fullySettled\) \{[\s\S]*?onSelectEntry\(null\);\s*return;\s*\}\s*setLastSettledEntryId/);
 assert.match(repo,/select\("id,completed_by,completed_at"\)/);
 assert.match(view,/selectedMovement.completed_at/);
 assert.match(view,/selectedMovement.is_warranty/);
 assert.doesNotMatch(view,/Não foi possível consultar os detalhes da baixa/);
});
test("foto da verificação e comprovante usam visualizador, com rotação apenas se autorizada",()=>{
 const phone=read("src/features/whatsapp-channels/presentation/WhatsAppNumberVerification.tsx");
 const viewer=read("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx");
 const evidence=read("src/features/finance/presentation/FinanceOrderEvidenceGallery.tsx");
 assert.match(phone,/<ContactPhotoPreview url=\{result.avatar\}/);
 assert.match(evidence,/onSaveRotation=\{canRotate&&isFinancialEvidenceImage/);
 assert.match(viewer,/Salvar rotação/);
 assert.match(viewer,/data-crm-media-overlay/);
});

test("salvar rotação não desloca botões de giro e documentos abrem pelo nome ou miniatura",async()=>{
 const viewer=read("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx");
 const modal=read("src/features/orders/presentation/OrderImages.tsx");
 const panel=read("src/features/finance/presentation/FinanceDocumentsPanel.tsx");
 const gallery=read("src/features/finance/presentation/FinanceOrderEvidenceGallery.tsx");
 const controls=viewer.slice(viewer.indexOf('aria-label="Controles da imagem"'),viewer.indexOf('data-media-rotation-save-slot="true"'));
 assert.match(controls,/<RotateCw size=\{17\}/);
 assert.doesNotMatch(controls,/Salvar rotação/);
 assert.match(viewer,/data-media-rotation-save-slot="true"/);
 assert.match(viewer,/rotationDirty\|\|savingRotation\?"":"invisible"/);
 assert.match(viewer,/grid-cols-\[minmax\(0,1fr\)_auto_minmax\(0,1fr\)\]/);
 assert.match(viewer,/disabled=\{!rotationDirty\|\|savingRotation\}/);
 assert.doesNotMatch(viewer,/Salvar rotação" className="absolute left-4 top-4/);
 assert.match(modal,/<UnionWhatsAppMediaViewer/);
 assert.match(modal,/onSaveRotation=\{saveRotation\}/);
 assert.doesNotMatch(modal,/const rotationActions|const saveRotationAction/);
 assert.match(panel,/<EvidencePhoto document=\{item\} organizationId=\{organizationId\} label=\{item.file_name\} compact/);
 assert.equal((panel.match(/onClick=\{\(\) => void view\(item\)\}/g)||[]).length,2);
 assert.doesNotMatch(panel,/<Eye size=|> Abrir<\/AdminButton>/);
 assert.match(panel,/showActions && <th/);
 assert.match(gallery,/compact \? "h-10"/);
 for(const [name,source] of Object.entries({viewer,modal,panel,gallery}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});

test("rodapés administrativos alinham ações à direita, inclusive Fechar isolado",async()=>{
 const layout=read("src/shared/ui/admin/AdminLayout.tsx");
 const footer=layout.slice(layout.indexOf('data-admin-dialog-footer="true"'),layout.indexOf('data-admin-dialog-footer="true"')+500);
 assert.match(footer,/flex shrink-0 flex-wrap items-center justify-end gap-2/);
 assert.match(footer,/footerClassName/);
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 const statementFooter=entries.slice(entries.indexOf(": settlementDialogOpen || editingSelectedEntry ? null : <div"),entries.indexOf("\n    >",entries.indexOf(": settlementDialogOpen || editingSelectedEntry ? null : <div")));
 assert.match(statementFooter, /className="mr-auto" onClick=\{closeSelectedEntry\}>Fechar/);
 assert.ok(statementFooter.indexOf(">Fechar</AdminButton>")<statementFooter.indexOf("Cancelar baixa"));
 assert.match(statementFooter, /onClick=\{closeSelectedEntry\}>Fechar/);
 const files=[
   ["src/features/finance/presentation/FinanceEntriesSection.tsx",/footer=\{reversingOpen \? <div className="flex justify-end gap-2"[\s\S]*?: reportedOpen \? <div className="flex justify-end gap-2"[\s\S]*?: settlementDialogOpen \|\| editingSelectedEntry \? null : <div className="flex w-full flex-wrap items-center justify-end gap-2"/],
   ["src/features/finance/presentation/FinanceCategoriesSection.tsx",/const listingFooter = <div className="flex flex-wrap items-center justify-end/],
   ["src/features/finance/presentation/FinancePaymentMethodsSection.tsx",/const editorFooter = <div className="flex flex-wrap items-center justify-end/],
   ["src/features/orders/presentation/OrderCompletionModal.tsx",/footer=\{<div className="flex w-full min-w-0 flex-wrap justify-end gap-2"/],
   ["src/shared/ui/admin/PdfPreviewDialog.tsx",/footer=\{<div className="flex w-full flex-wrap items-center justify-end/],
   ["src/features/whatsapp-channels/presentation/WhatsAppAttendanceSettings.tsx",/footer=\{<div className="flex w-full flex-wrap items-center justify-end/]
 ];
 for(const [path,pattern] of files){
   const source=read(path);
   assert.match(source,pattern,path);
   assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code);
 }
});

test("contas a receber usam criação e garantias sugerem vencimento a partir da conclusão da OS",async()=>{
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 const setup=read("src/features/finance/presentation/FinanceWarrantyReceivableSetup.tsx");
 const migration=read("supabase/migrations-archive/20261208172406_finance_receivables_creation_date.sql");
 assert.match(entries,/completionDate=\{finance.detailQuery.data.issue_date\}/);
 assert.match(setup,/useState\(\(\)=>completionDate \|\| todayDate\(\)\)/);
 assert.match(entries,/isReceivable \? "Criação" : "Vencimento"/);
 assert.match(entries,/isReceivable \? formatCreationDate\(entry\) : formatDate\(entry.next_due_date\)/);
 assert.match(entries,/timeZone: "America\/Maceio"/);
 assert.match(migration,/entry.created_at >= \(p_date_from::timestamp at time zone 'America\/Maceio'\)/);
 assert.match(migration,/entry.created_at < \(\(p_date_to\+1\)::timestamp at time zone 'America\/Maceio'\)/);
 assert.doesNotMatch(migration,/update public.financial_entries|update public.financial_installments/i);
 for(const [name,source] of Object.entries({entries,setup}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});

test("visualizador sobreposto não revela o fundo branco na borda do modal",()=>{
 const styles=read("src/styles/index.css");
 const viewer=read("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx");
 const rule=styles.match(/\[data-admin-dialog-content="true"\]:has\(\[data-crm-media-overlay="true"\]\)\s*\{([^}]+)\}/)?.[1]||"";
 assert.match(rule,/border-color:\s*transparent\s*!important/);
 assert.match(rule,/background-clip:\s*padding-box\s*!important/);
 assert.match(rule,/outline:\s*none\s*!important/);
 assert.match(rule,/box-shadow:\s*none\s*!important/);
 assert.doesNotMatch(rule,/border-width|border:\s*0/);
 assert.match(viewer,/data-crm-media-overlay="true"/);
});


test("finance evidence overlay is isolated from the parent geometry and statement closes without an empty exit frame",async()=>{
 const css=read("src/styles/index.css");
 const viewer=read("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx");
 const layout=read("src/shared/ui/admin/AdminLayout.tsx");
 const gallery=read("src/features/finance/presentation/FinanceOrderEvidenceGallery.tsx");
 const view=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 const edge=css.match(/:has\(> \[data-crm-media-overlay="true"\]\[data-crm-media-placement="drawer"\]\)\s*\{([^}]+)\}/)?.[1]||"";
 assert.match(edge,/border-color: color-mix/);
 assert.doesNotMatch(edge,/border-width|padding:|height:|width:/);
 const layer=css.match(/\[data-admin-dialog-content="true"\] > \[data-crm-media-overlay="true"\]\[data-crm-media-placement="drawer"\]\s*\{([^}]+)\}/)?.[1]||"";
 assert.match(layer,/position: absolute/);
 assert.match(layer,/contain: strict/);
 assert.match(layer,/inset: 0/);
 assert.match(viewer,/data-crm-media-placement=\{detached\?"detached":placement\}/);
 assert.match(gallery,/useLayoutEffect\(\(\)=>\{\s*const anchor=anchorRef.current/);
 assert.match(layout,/onEscapeKeyDown=\{event =>/);
 assert.match(view,/\{selectedMovement && <AdminDialog key=\{selectedMovement.id\} open onClose=/);
 assert.doesNotMatch(view,/open=\{Boolean\(selectedMovement\)\}/);
 for(const [name,source] of Object.entries({viewer,layout,gallery,view}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});
