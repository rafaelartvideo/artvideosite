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
 assert.match(entries,/await finance.settlementMutation.mutateAsync\(draft\);\s*setLastSettledEntryId/);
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
