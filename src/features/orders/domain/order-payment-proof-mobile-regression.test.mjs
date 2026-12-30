import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("Concluir OS exibe Usar celular no cabeçalho da seção de evidências", async () => {
  const proof = read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
  const modal = read("src/features/orders/presentation/OrderCompletionModal.tsx");
  const header = modal.indexOf('<Section title="Evidências de conclusão" actions={');
  const mobile = modal.indexOf("<OrderChecklistMobileBridge", header);
  assert.ok(header > 0 && mobile > header && mobile < modal.indexOf("<OrderCompletionEvidenceSection", mobile));
  assert.doesNotMatch(proof, /<OrderChecklistMobileBridge/);
  assert.match(modal, /scope="payment-proof"/);
  assert.match(modal, /disabled=\{saving\}/);
  assert.match(modal, /onDocumentsUpdated=\{completion\.refreshPaymentProofFromMobile\}/);
  assert.ok((await transformWithEsbuild(proof,"OrderCompletionPaymentSection.tsx",{loader:"tsx"})).code.length > 200);
  assert.ok((await transformWithEsbuild(modal,"OrderCompletionModal.tsx",{loader:"tsx"})).code.length > 200);
});

test("QR e código reutilizam sessão temporária de documentos e enviam comprovante de pagamento", async () => {
  const bridge = read("src/features/checklists/presentation/OrderChecklistMobileBridge.tsx");
  const capture = read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
  const gateway = read("src/features/checklists/infrastructure/order-mobile-checklist.gateway.ts");
  const mobile = read("src/features/checklists/presentation/MobileOrderChecklistPage.tsx");
  const docs = read("src/features/checklists/presentation/MobileOrderDocumentsSection.tsx");
  for(const [file, source] of [
    ["OrderChecklistMobileBridge.tsx",bridge],
    ["MobileDeviceCapturePage.tsx",capture],
    ["MobileOrderChecklistPage.tsx",mobile],
    ["MobileOrderDocumentsSection.tsx",docs],
  ]) assert.ok((await transformWithEsbuild(source,file,{loader:"tsx"})).code.length > 200,file);
  assert.match(bridge,/scope\?: "checklist" \| "documents" \| "payment-proof"/);
  assert.match(bridge,/&mode=payment-proof/);
  assert.match(bridge,/onDocumentsUpdated\?\.\(\)/);
  assert.match(capture,/mode: session\.mode/);
  assert.match(gateway,/mode: data\.session\.mode === "payment-proof"/);
  assert.match(mobile,/mobile_flow === "payment-proof"/);
  assert.match(docs,/paymentProofOnly\s*=\s*false/);
  assert.match(docs,/completion_evidence\?\.delivery_enabled/);
  assert.match(docs,/comprovante de pagamento/);
});

test("Edge Function mantém autorização, tipo de comprovante e contexto na sessão, sem ampliar escopo", () => {
  const edge = read("supabase/functions/order-mobile-checklist/index.ts");
  const sql = read("supabase/migrations-archive/20261103170142_order_mobile_payment_proof_capture_context.sql");
  assert.match(sql,/add column if not exists mobile_flow/);
  assert.match(sql,/mobile_flow in \('','payment_proof'\)/);
  assert.match(edge,/authenticatedUser\(request, supabaseUrl, anonKey\)/);
  assert.match(edge,/memberHasPermission\(admin, organizationId, user\.id, "orders\.section\.images"\)/);
  assert.match(edge,/\(session\.mobile_flow === "payment_proof" \|\| terminalEvidenceType\(session\.mobile_flow\)\) && kind !== "attachment"/);
  assert.match(edge,/const normalizedType = data\.name\.trim/);
  assert.match(edge,/Evidências devem ser JPG, PNG, WebP, PDF ou vídeo/);
  assert.match(edge,/mode: data\.mobile_flow === "payment_proof"/);
  assert.match(edge,/mobile_flow: session\.mobile_flow === "payment_proof"/);
});

test("upload móvel valida existência do arquivo e atualiza a conclusão em tempo real", async () => {
  const hook = read("src/features/orders/application/useOrderCompletion.ts");
  const bridge = read("src/features/checklists/presentation/OrderChecklistMobileBridge.tsx");
  assert.match(hook,/const refreshPaymentProofFromMobile = useCallback/);
  assert.match(hook,/getOrderCompletionEvidenceConfig\(organizationId, String\(detail\.id\)\)/);
  assert.match(hook,/config\.payment_attached/);
  assert.match(hook,/config\.delivery_attached/);
  assert.doesNotMatch(hook, /"attachment-types", "active"/);
  assert.match(hook,/setPaymentProofAlreadyOnOrder\(config\.payment_attached\)/);
  assert.match(hook,/setPaymentProofFiles\(current => current.filter\(item => item !== file\)\)/);
  assert.match(hook,/paymentProofRequired && !paymentProofFile && !paymentProofAttached && !paymentProofAlreadyOnOrder/);
  assert.match(bridge,/row\.order_updated_at/);
  assert.match(hook,/setDeliveryEvidenceAlreadyOnOrder\(config\.delivery_attached\)/);
  assert.match(bridge,/queryClient\.invalidateQueries/);
  assert.ok((await transformWithEsbuild(hook,"useOrderCompletion.ts",{loader:"ts"})).code.length > 200);
});

test("evidências salvas pelo celular usam miniatura e visualizador nas duas telas", async () => {
  const desktop = read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
  const mobile = read("src/features/checklists/presentation/MobileOrderDocumentsSection.tsx");
  const edge = read("supabase/functions/order-mobile-checklist/index.ts");
  const hook = read("src/features/orders/application/useOrderCompletion.ts");
  for (const [name, source] of [["desktop.tsx", desktop], ["mobile.tsx", mobile]]) {
    assert.ok((await transformWithEsbuild(source, name, {loader:"tsx"})).code.length > 200);
    assert.match(source, /UnionWhatsAppMediaViewer/);
    assert.match(source, /object-cover/);
  }
  assert.match(desktop, /useMediaUrl\(!file \? saved\?\.media_id : null\)/);
  assert.match(desktop, /item\.attachment_type_id === typeId/);
  assert.match(desktop, /completion\.canAttachPaymentProof \? documents\.data/);
  assert.match(mobile, /documents\.completion_previews/);
  assert.match(edge, /\.eq\("organization_id", organizationId\)\.eq\("service_order_id", session\.service_order_id!\)/);
  assert.match(edge, /\.is\("situation_id", null\)\.in\("attachment_type_id", evidenceTypeIds\)/);
  assert.match(edge, /createSignedUrl\(media\.storage_path, Math\.min\(remainingSeconds, 300\)\)/);
  const refresh = hook.slice(hook.indexOf("const refreshPaymentProofFromMobile"), hook.indexOf("const choosePaymentProof"));
  assert.doesNotMatch(refresh, /setPaymentProofFile\(null\)|setDeliveryEvidenceFile\(null\)/);
});

test("captura móvel de encerramento tem escopo exclusivo, valida tentativa pendente e atualiza evidência",async()=>{
 const edge=read("supabase/functions/order-mobile-checklist/index.ts");
 const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
 const bridge=read("src/features/checklists/presentation/OrderChecklistMobileBridge.tsx");
 const page=read("src/features/checklists/presentation/MobileOrderChecklistPage.tsx");
 const docs=read("src/features/checklists/presentation/MobileOrderDocumentsSection.tsx");
 const sql=read("supabase/migrations-archive/20261208191437_terminal_evidence_mobile_capture_scopes.sql");
 assert.match(dialog,/scope=\{isReturn\?"terminal-return":"terminal-disposal"\}/);
 assert.match(dialog,/onDocumentsUpdated=\{refreshMobileEvidence\}/);
 assert.match(dialog,/Date.parse\(a.created_at\|\|""\)>=Date.parse\(attempt.started_at\)/);
 assert.match(bridge,/scope === "payment-proof" \|\| terminalEvidence/);
 assert.match(bridge,/onDocumentsUpdated\?\.\(\)/);
 assert.match(edge,/requireTerminalEvidenceAccess/);
 assert.match(edge,/orders.complete/);
 assert.match(edge,/situation\?\.slug!==expected/);
 assert.match(edge,/permissionKey!=="orders.section.images"/);
 assert.match(edge,/Tipo de evidência não autorizado para esta conexão/);
 assert.match(edge,/if\(terminalType\)return name===terminalType/);
 assert.match(page,/Boolean\(data.documents.terminal_evidence\)/);
 assert.match(docs,/if\(documents.terminal_evidence\)return normalized===documents.terminal_evidence/);
 assert.match(sql,/'terminal_return','terminal_disposal'/);
 assert.ok((await transformWithEsbuild(dialog,"OrderTerminalExitDialog.tsx",{loader:"tsx"})).code);
 assert.ok((await transformWithEsbuild(edge,"index.ts",{loader:"ts"})).code);
});


test("remoção de evidência e títulos do celular respeitam escopo e atualizam a conclusão",async()=>{
 const edge=read("supabase/functions/order-mobile-checklist/index.ts");
 const gateway=read("src/features/checklists/infrastructure/order-mobile-checklist.gateway.ts");
 const desktop=read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
 const hook=read("src/features/orders/application/useOrderCompletion.ts");
 const mobile=read("src/features/checklists/presentation/MobileOrderDocumentsSection.tsx");
 const page=read("src/features/checklists/presentation/MobileOrderChecklistPage.tsx");
 const app=read("src/app/App.tsx");
 assert.match(edge,/documents.completion_previews.some\(item => item.link_id === linkId\)/);
 assert.match(edge,/orders.documents.remove/);
 assert.match(edge,/rpc\("remove_mobile_order_evidence_v1"/);
 assert.match(edge,/can_manage_checklist: !evidenceOnly && canChecklist/);
 assert.match(gateway,/action: "remove_evidence"/);
 assert.match(mobile,/removeMobileOrderEvidence\(pairing.id,pairing.token,linkId\)/);
 assert.match(mobile,/documents.can_remove_evidence&&preview.link_id/);
 assert.match(desktop,/completion.removeSavedEvidence\(saved.id\)/);
 assert.match(hook,/if\(!config.payment_attached\)setPaymentProofAttached\(false\)/);
 assert.match(hook,/if\(!config.delivery_attached\)setDeliveryEvidenceAttached\(false\)/);
 assert.match(page,/accessTitle=accessMode==="payment-proof"\?"Evidências de conclusão"/);
 assert.doesNotMatch(page,/Abrindo checklist/);
 assert.doesNotMatch(app,/Abrindo checklist da OS/);
 assert.match(app,/<MobileOrderAccessFallback/);
 assert.match(mobile,/Enviando evidência/);
 for(const [name,source] of Object.entries({desktop,mobile,page,app,hook,edge}))assert.ok((await transformWithEsbuild(source,name,{loader:name==="hook"||name==="edge"?"ts":"tsx"})).code);
});
