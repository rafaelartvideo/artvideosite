import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = (path)=>readFileSync(path,"utf8");

test("Encerramentos especiais exigem evidência e destino de peças, com assinatura opcional",async()=>{
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const signature=read("src/features/orders/presentation/OrderSignatureRequestDialog.tsx");
  const repo=read("src/features/orders/infrastructure/order-terminal-exit.repository.ts");

  assert.match(actions,/onTerminalExit\("disposal_confirmed"\)/);
  assert.match(actions,/onTerminalExit\("returned_unrepaired"\)/);
  assert.doesNotMatch(actions,/Encerrar sem reparo/);
  assert.match(actions,/canStartReturn && <AdminButton/);
  assert.match(actions,/canTerminalExit && awaitingReturn && <BtnPrimary/);
  assert.match(actions,/onTerminalExit\("disposal_confirmed"\)/);
  assert.match(actions,/const canTerminalExit = hasPermission\("orders.complete"\)/);
  assert.match(page,/OrderTerminalExitDialog/);
  assert.match(page,/is_solved:result\.outcome==="disposal_confirmed"/);
  assert.match(page,/returned_unrepaired","disposal_confirmed/);
  assert.match(page,/onTerminalExit=\{outcome => \{[\s\S]*?setTerminalInitialReason\(rejected\?[\s\S]*?setTerminalOutcome\(outcome\)/);
  assert.doesNotMatch(page,/supabase\.rpc\("complete_disposal_service_order"/);
  assert.match(signature,/preferredDocumentType/);
  assert.match(dialog,/listOrderSignatureRequests/);
  assert.match(dialog,/signedRequests/);
  assert.match(dialog,/attachOrderSituationDocument/);
  assert.match(dialog,/physical_confirmed:choice\.decision==="reusable"&&choice\.physical/);
  assert.match(dialog,/reason\.trim\(\)\.length>=8/);
  assert.match(dialog,/reason\.trim\(\)\.length>=8&&!invalidStock/);
  assert.doesNotMatch(dialog,/acknowledged|setAcknowledged/);
  assert.match(dialog,/completeOrderTerminalExit/);
  assert.match(repo,/complete_order_terminal_exit_v1/);
  assert.match(repo,/get_order_exit_stock_v1/);

  for(const [p,c] of [["OrderDetailsPage.tsx",page],["OrderDetailsActions.tsx",actions],
    ["OrderTerminalExitDialog.tsx",dialog],["OrderSignatureRequestDialog.tsx",signature],
    ["order-terminal-exit.repository.ts",repo]]){
    assert.ok((await transformWithEsbuild(c,p,{loader:p.endsWith("tsx")?"tsx":"ts"})).code.length>100,p);
  }
});

test("Migrações originais protegem termo, evidência, decisão física e situação",()=>{
  const setup=read("supabase/migrations-archive/20261117214500_order_exit_terms_situations_custody.sql");
  const rpc=read("supabase/migrations-archive/20261117215500_service_order_terminal_exit_secure_rpc.sql");
  const guards=read("supabase/migrations-archive/20261117215800_guard_special_terminal_situations.sql");
  const unified=read("supabase/migrations-archive/20261123095700_unify_signed_unrepaired_returns.sql");
  const noWarranty=read("supabase/migrations-archive/20261123104000_unrepaired_returns_no_warranty.sql");
  const losses=read("supabase/migrations-archive/20261117215900_financial_losses_signed_terminal_outcomes.sql");
  const finance=read("src/features/finance/presentation/FinanceLossesSection.tsx");
  assert.match(setup,/TERMO_DESCARTE/);
  assert.match(setup,/TERMO_DEVOLUCAO_SEM_REPARO/);
  assert.match(setup,/require_external_signature,\s*require_employee_signature/);
  assert.match(setup,/service_order_terminal_closures/);
  assert.match(setup,/service_order_terminal_stock_lines/);
  assert.match(rpc,/r\.signed_at is not null/);
  assert.match(rpc,/r\.final_pdf_hash is not null/);
  assert.match(rpc,/evidência de descarte/);
  assert.match(rpc,/evidência de devolução/);
  assert.match(rpc,/quantity_restored/);
  assert.match(rpc,/return_qty/);
  assert.match(unified,/service_order_quote_proposals/);
  assert.match(unified,/approval_status is distinct from/);
  assert.match(unified,/close_rejected_quote_return_v1/);
  assert.match(noWarranty,/is_solved=\(v_outcome=\x27disposal_confirmed\x27\)/);
  assert.match(noWarranty,/v_os\.closure_outcome in \(\x27rejected_quote_return\x27,\x27returned_unrepaired\x27,\x27disposal_confirmed\x27\)/);
  assert.match(rpc,/record_inventory_movement/);
  assert.match(rpc,/revoke execute on function public\.complete_disposal_service_order/);
  assert.match(guards,/special_order_exit/);
  assert.match(guards,/trg_guard_signed_terminal_order_situation/);
  assert.match(losses,/finance_losses_unified_v1/);
  assert.match(losses,/0::numeric\(14,2\) as amount/);
  assert.match(finance,/FinanceServiceOrderLink/);
  assert.match(finance,/Consultar termo assinado/);
  assert.match(finance,/isTerminalLoss\(selected\)/);
});


test("devolução e descarte usam um só AdminDialog com assinatura, QR e atualização automática",async()=>{
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const signer=read("src/features/orders/presentation/OrderSignatureRequestDialog.tsx");
  const qr=read("src/features/orders/presentation/SignatureQrDialog.tsx");
  const whatsapp=read("src/features/orders/application/order-signature-whatsapp.ts");
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const requests=read("src/features/orders/presentation/OrderSignatureRequestsSection.tsx");

  for(const [path,source] of [
    ["OrderTerminalExitDialog.tsx",dialog],["OrderSignatureRequestDialog.tsx",signer],
    ["SignatureQrDialog.tsx",qr],["OrderDetailsPage.tsx",page],
    ["OrderSignatureRequestsSection.tsx",requests],
  ]) assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code.length>100,path);
  assert.ok((await transformWithEsbuild(whatsapp,"order-signature-whatsapp.ts",{loader:"ts"})).code.length>100);
  assert.match(dialog,/transitionKey=\{step==="form"\?\(initiating\?"start":"confirm"\):step\}/);
  assert.match(dialog,/bodyRef=\{dialogBodyRef\}/);
  assert.match(dialog,/preparingText=\{outcome/);
  assert.match(dialog,/Preparando devolução/);
  assert.match(dialog,/<OrderSignatureRequestDialog[\s\S]*?embedded open/);
  assert.match(dialog,/<SignatureQrDialog embedded/);
  assert.match(dialog,/document_signature_requests/);
  assert.match(dialog,/setInterval/);
  assert.doesNotMatch(dialog,/RefreshCcw/);
  assert.doesNotMatch(dialog,/1\. Motivo e destinação/);
  assert.match(dialog,/stock\.length>0 && <section/);
  assert.match(signer,/if \(embedded\)/);
  assert.match(qr,/if \(embedded\)/);
  assert.match(signer,/getOrderWhatsAppAvailability/);
  assert.match(signer,/sendOrderSignatureViaUnionWhatsApp/);
  assert.doesNotMatch(signer,/sendSacDigitalSignatureInvite/);
  assert.match(requests,/sendOrderSignatureViaUnionWhatsApp/);
  assert.match(whatsapp,/order_recipients/);
  assert.match(whatsapp,/os_join/);
  assert.match(whatsapp,/startUnionWhatsAppWithFirstMessage/);
  const realtimeMigration=read("supabase/migrations-archive/20261120151014_enable_document_signature_realtime_for_terminal_exit.sql");
  assert.match(realtimeMigration,/ALTER PUBLICATION supabase_realtime ADD TABLE public\.document_signature_requests/);
  assert.match(page,/templatesLoading=\{printTemplates\.loading\}/);
});


test("devolução pendente permanece aberta e retoma o mesmo modal",async()=>{
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const migration=read("supabase/migrations-archive/20261127111200_order_unrepaired_return_stages.sql");
  assert.match(dialog,/startUnrepairedReturn/);
  assert.match(dialog,/getUnrepairedReturn/);
  assert.match(dialog,/cancelUnrepairedReturn/);
  assert.match(dialog,/!initiating&&<>/);
  assert.equal((dialog.match(/<AdminDialog open/g)||[]).length,1);
  assert.match(actions,/awaitingReturn && <BtnPrimary/);
  assert.match(migration,/for update/);
  assert.match(migration,/set situation_id=sid,updated_at=now\(\)/);
  assert.match(migration,/set situation_id=a.prior_situation_id/);
  assert.match(migration,/r.created_at>=a.started_at/);
  assert.match(migration,/m.created_at>=a.started_at/);
  assert.match(migration,/trg_guard_unrepaired_return_transition/);
  assert.match(migration,/orders.complete/);
  assert.ok((await transformWithEsbuild(dialog,"OrderTerminalExitDialog.tsx",{loader:"tsx"})).code.length>100);
});

test("notificação abre conversa com rascunho e registra somente envio confirmado",async()=>{
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const draft=read("src/features/whatsapp-channels/presentation/WhatsAppDraftConversation.tsx");
  const sql=read("supabase/migrations-archive/20261127111200_order_unrepaired_return_stages.sql");
  assert.match(dialog,/Cliente notificado/);
  assert.match(dialog,/markUnrepairedReturnNotified/);
  assert.match(dialog,/open=\{!notificationConversationOpen&&!creatingPartner\}/);
  assert.match(page,/initialMessage:message,onNotificationSent:onSent/);
  assert.match(modal,/firstSendIdRef.current.id,confirmNotification/);
  assert.match(inbox,/result.provider_message_id&&threadId===initialConversationId/);
  assert.match(inbox,/setFinishedFirstMessage\(initialMessage\)/);
  assert.match(draft,/useState\(initialMessage\)/);
  assert.match(sql,/msg.sender_user_id=auth.uid\(\)/);
  assert.match(sql,/msg.delivery_status in \('sent','delivered','read'\)/);
  assert.match(sql,/notification_message_id=m.id/);
  for(const [name,source] of [["dialog",dialog],["page",page],["modal",modal],["inbox",inbox],["draft",draft]])
    assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code.length>100,name);
});

test("segunda etapa tem dados do cliente, progresso real e anexo automático",async()=>{
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  assert.doesNotMatch(dialog,/OS aberta · Equipamento sob responsabilidade da assistência/);
  assert.doesNotMatch(dialog,/2\. Aguardando retirada sem reparo/);
  assert.match(dialog,/WhatsAppBrandIcon size=\{16\}/);
  assert.match(dialog,/customerCompany\?"CNPJ":"CPF"/);
  assert.match(dialog,/Notificação não enviada \(opcional\)/);
  assert.match(dialog,/if\(file\)void upload\(file\)/);
  assert.match(dialog,/uploadGate\.current=true/);
  assert.match(dialog,/<AdminButton variant="quaternary" disabled=\{submitting\|\|uploading\|\|loading\|\|signedRequests\.length>0\} onClick=\{\(\)=>setCancelConfirm\(true\)\}><Ban size=\{16\}\/> Cancelar<\/AdminButton>/);
  assert.match(dialog,/Sem assinatura \(opcional\)/);
  assert.match(dialog,/<CheckCircle2 size=\{16\}\/> Confirmar/);
  assert.ok((await transformWithEsbuild(dialog,"OrderTerminalExitDialog.tsx",{loader:"tsx"})).code.length>100);
});

test("início da devolução atualiza rodapé sem recarregar página e protege cache contra leitura antiga",async()=>{
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const details=read("src/features/orders/application/useOrderDetails.ts");
  const modal=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  assert.match(modal,/await onReturnChanged\?\.\(saved\)/);
  assert.match(modal,/await onReturnChanged\?\.\(null,attempt.prior_situation_id\)/);
  assert.match(page,/await details.syncConfirmedOrderPatch\(detail.id/);
  assert.match(details,/setDetail\(apply\)/);
  assert.match(details,/setSelectedOrder\(apply\)/);
  assert.match(details,/cancelQueries\(\{ queryKey: key, exact: true \}/);
  assert.match(details,/currentOrder: \{ \.\.\.current.currentOrder, \.\.\.patch \}/);
  assert.match(details,/const isSelected=\(\)=>selectionRef\.current\.orderId===orderId&&selectionRef\.current\.organizationId===organizationId/);
  assert.match(details,/const key = \[\.\.\.queryKeys\.orders\.detail\(orderId\), organizationId\]/);
  assert.match(details,/await queryClient\.cancelQueries\(\{ queryKey: key, exact: true \}, \{ revert: false \}\)/);
  assert.match(details,/await queryClient\.invalidateQueries\(\{ queryKey: queryKeys\.orders\.all, refetchType: "none" \}\)/);
  assert.match(details,/if\(isSelected\(\)\)void queryClient\.refetchQueries\(\{queryKey:key,exact:true,type:"active"\}\)/);
  const sync=details.slice(details.indexOf("const syncConfirmedOrderPatch"),details.indexOf("const openDetail"));
  assert.doesNotMatch(sync,/detailQuery\.refetch\(/);
  assert.ok(sync.indexOf("await queryClient.cancelQueries")<sync.indexOf("queryClient.setQueryData<typeof detailQuery.data>"));
  assert.ok(sync.indexOf("queryClient.setQueryData<typeof detailQuery.data>")<sync.indexOf("queryClient.refetchQueries"));
  for(const [name,source,loader] of [["page",page,"tsx"],["details",details,"ts"],["modal",modal,"tsx"]])
    assert.ok((await transformWithEsbuild(source,name+"."+loader,{loader})).code.length>100);
});

test("devolução tem uma única ação em qualquer fase do orçamento e mantém histórico de assinaturas",async()=>{
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const quote=read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const modal=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const signature=read("src/features/orders/presentation/OrderSignatureRequestDialog.tsx");
  const documents=read("src/features/orders/presentation/OrderSignatureRequestsSection.tsx");
  assert.doesNotMatch(quote,/Finalizar devolução|onRequestReturn|canCompleteReturn/);
  assert.match(quote,/footerHost && !awaitingReturn && proposal/);
  assert.match(actions,/const canStartReturn = canTerminalExit && !awaitingExit && !isDisposal/);
  assert.match(page,/quoteState\.status==="rejected"/);
  assert.match(documents,/const visibleRequests = requests;/);
  assert.match(modal,/existingRequests=\{requests\}/);
  assert.match(modal,/onRefreshRequests=\{refreshSignatures\}/);
  assert.match(modal,/if\(!result\.reused\|\|feedback\.type==="error"\)/);
  assert.match(signature,/previousAttemptRequest/);
  assert.match(signature,/cancelPreviousAttemptRequest/);
  assert.match(signature,/reused: true/);
  for(const [name,source] of [["actions",actions],["quote",quote],["page",page],["modal",modal],["signature",signature],["documents",documents]])
    assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code.length>100);
});

test("devolução exige encaminhamento da versão atual do orçamento, mas preserva retomada",()=>{
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  assert.match(page,/const returnQuoteForwarded = !quoteWorkflowEnabled/);
  assert.match(page,/const returnQuoteForwarded = !quoteWorkflowEnabled \|\| Boolean\(quoteState\?\.orderId === detail\?\.id && quoteState\.status === "rejected"\)/);
  assert.match(page,/returnQuoteForwarded=\{returnQuoteForwarded\}/);
  assert.match(page,/!awaitingUnrepairedReturn && !returnQuoteForwarded\)return/);
  assert.match(actions,/const canStartReturn = canTerminalExit && !awaitingExit && !isDisposal && returnQuoteForwarded/);
  assert.match(actions,/canTerminalExit && awaitingReturn && <BtnPrimary/);
});

test("rejeição com devolução usa operação única e abre a segunda etapa",async()=>{
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const quote=read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const repo=read("src/features/orders/infrastructure/order-quote.repository.ts");
  const sql=read("supabase/migrations-archive/20261127130707_atomic_quote_rejection_and_return.sql");
  assert.match(quote,/if\(action==="reject"\)\{setReason\(""\);setStartReturnOnReject\(false\);setStartDisposalOnReject\(false\);\}/);
  assert.doesNotMatch(quote,/setStartReturnOnReject\(canStartReturn\)/);
  assert.match(quote,/<Switch id="reject-start-return" checked=\{startReturnOnReject\}/);
  assert.match(quote,/await rejectQuoteAndStartReturn\(org,orderId,proposal.version,reason\)/);
  assert.match(quote,/onReturnStarted\?\.\(startedReturn\)/);
  assert.match(page,/onReturnStarted=\{attempt=>\{/);
  assert.match(repo,/rpc\("reject_quote_and_start_unrepaired_return_v1"/);
  assert.match(sql,/public\.manage_service_order_quote_v1/);
  assert.match(sql,/public\.start_order_unrepaired_return_v1/);
  assert.match(sql,/guard_quote_during_unrepaired_return/);
  assert.match(sql,/Rejeite o orçamento antes de iniciar a devolução/);
  assert.ok((await transformWithEsbuild(quote,"OrderQuoteWorkspace.tsx",{loader:"tsx"})).code.length>100);
});


test("reprovação com devolução abre confirmação diretamente com tentativa retornada",()=>{
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  assert.ok(page.includes("setTerminalInitialAttempt(attempt)"));
  assert.ok(page.includes("initialAttempt={terminalInitialAttempt}"));
  assert.ok(dialog.includes("useState<UnrepairedReturnAttempt|null>(initialAttempt||null)"));
  assert.ok(dialog.includes("preparing={!initialAttempt&&"));
  assert.ok(dialog.includes("className=\"w-[calc(100vw-1.5rem)] max-w-3xl\""));
});

test("devolução e descarte permitem ausência de assinatura sem relaxar evidência",()=>{
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const repo=read("src/features/orders/infrastructure/order-terminal-exit.repository.ts");
  const sql=read("supabase/migrations-archive/20261202184216_optional_unrepaired_return_signature.sql");
  assert.ok(dialog.includes("&&attempt&&evidenceId"));
  assert.ok(dialog.includes("evidenceOptions.some(a=>a.media_id===evidenceId)"));
  assert.doesNotMatch(dialog,/acknowledged|setAcknowledged/);
  assert.ok(dialog.includes("signatureRequestId:signatureId||null"));
  assert.ok(repo.includes("signatureRequestId:string|null"));
  assert.ok(sql.includes("alter column signature_request_id drop not null"));
  assert.ok(sql.includes("outcome <> 'disposal_confirmed' or signature_request_id is not null"));
  assert.ok(sql.includes("if v_outcome='disposal_confirmed' or p_signature_request_id is not null then"));
  assert.ok(sql.includes("c.signature_request_id is null or (r.created_at>=a.started_at and r.signed_at>=a.started_at)"));
  assert.ok(sql.includes("m.created_at>=a.started_at"));
});

test("orçamento reprovado oferece descarte sem liberar reparo ou ignorar permissões",()=>{
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const rule=actions.match(/const canStartDisposal = ([^;]+);/)?.[1];
  assert.ok(rule);
  const canStartDisposal=new Function("canTerminalExit","awaitingExit","isDisposal","quoteExecutionAllowed","returnQuoteForwarded","returnAwaitingDiagnosis","return "+rule);
  assert.equal(canStartDisposal(true,false,false,false,true),true,"orçamento reprovado");
  assert.equal(canStartDisposal(true,false,false,false,false),false,"orçamento pendente ou em renegociação");
  assert.equal(canStartDisposal(true,false,false,true,false),true,"orçamento aprovado");
  assert.equal(canStartDisposal(false,false,false,false,true),false,"sem permissão ou OS encerrada");
  assert.equal(canStartDisposal(true,true,false,false,true),false,"devolução já iniciada");
  assert.equal(canStartDisposal(true,false,true,false,true),false,"OS de descarte tem fluxo próprio");
  assert.equal(canStartDisposal(true,false,false,true,false,true),false,"retorno em análise");
  assert.match(actions,/canStartDisposal && <AdminButton[^>]+onClick=\{\(\)=>onTerminalExit\("disposal_confirmed"\)\}/);
  assert.match(page,/const returnQuoteForwarded = !quoteWorkflowEnabled \|\| Boolean\(quoteState\?\.orderId === detail\?\.id && quoteState.status === "rejected"\)/);
  assert.match(actions,/const canResolve = [^;]+quoteExecutionAllowed/);
});

test("reprovação permite iniciar descarte ou devolução, sem selecionar os dois",async()=>{
  const quote=read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.ok(quote.includes('<Switch id="reject-start-disposal" checked={startDisposalOnReject}'));
  assert.ok(quote.includes("setStartDisposalOnReject(value=>!value);setStartReturnOnReject(false);"));
  assert.ok(quote.includes("setStartReturnOnReject(value=>!value);setStartDisposalOnReject(false);"));
  assert.ok(quote.includes('action==="reject" && startDisposalOnReject && canStartReturn && onDisposalStarted'));
  assert.ok(quote.includes("await rejectQuoteAndStartDisposal(org,orderId,proposal.version,reason)"));
  assert.ok(quote.indexOf("onDisposalStarted?.(startedDisposal)")>quote.indexOf("onStatusChange?.(result.status)"));
  assert.ok(page.includes("onDisposalStarted={attempt=>{"));
  const repo=read("src/features/orders/infrastructure/order-quote.repository.ts");
  const atomic=read("supabase/migrations-archive/20261208182328_atomic_quote_rejection_and_disposal.sql");
  assert.ok(repo.includes('rpc("reject_quote_and_start_disposal_v1"'));
  assert.ok(atomic.includes("public.manage_service_order_quote_v1"));
  assert.ok(atomic.includes("public.start_order_disposal_v1"));
  assert.ok(atomic.includes("q.version is distinct from p_version"));
  assert.ok(page.includes('setTerminalOutcome("disposal_confirmed");'));
  assert.ok((await transformWithEsbuild(quote,"OrderQuoteWorkspace.tsx",{loader:"tsx"})).code.length>100);
  assert.ok((await transformWithEsbuild(page,"OrderDetailsPage.tsx",{loader:"tsx"})).code.length>100);
});

test("situações automáticas não podem ser movimentadas na lista, detalhes ou Kanban",async()=>{
  const source=read("src/features/orders/domain/order-situation-lock.ts");
  const {code}=await transformWithEsbuild(source,"order-situation-lock.ts",{loader:"ts",format:"esm"});
  const {isOrderSituationLocked:locked}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  const quoted={service_type:{quote_workflow_enabled:true}};
  assert.equal(locked(quoted),true);
  for(const status of ["draft","awaiting_approval","rejected","renegotiation"])
    assert.equal(locked({...quoted,quote_proposal:{status}}),true,status);
  assert.equal(locked({...quoted,quote_proposal:{status:"approved"}}),false);
  assert.equal(locked({...quoted,quote_proposal:[{status:"approved"}]}),false);
  assert.equal(locked(quoted,true),false);
  assert.equal(locked({},false),true);
  assert.equal(locked({}),false);
  assert.equal(locked({completed_at:"now"}),true);
  assert.equal(locked({cancelled_at:"now"}),true);
  assert.equal(locked({situation:{slug:"aguardando-retirada-sem-reparo"}}),true);
  assert.equal(locked({situation:{slug:"aguardando-descarte"}}),true);
  assert.equal(locked({return_root_id:"r",return_classification:"analysis"}),true);
  assert.equal(locked({return_root_id:"r",return_classification:"unrelated"}),true);
  assert.equal(locked({return_root_id:"r",return_classification:"not_covered",quote_proposal:{status:"approved"}}),false);
  assert.equal(locked({...quoted,return_root_id:"r",return_classification:"covered"}),false);
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  assert.ok(actions.includes("!quoteMode && quoteExecutionAllowed && !returnAwaitingDiagnosis"));
  assert.ok(actions.includes("!isOrderSituationLocked(detail, quoteExecutionAllowed)"));
  for(const p of ["OrdersTable.tsx","OrdersKanban.tsx"])
    assert.ok(read("src/features/orders/presentation/"+p).includes("!isOrderSituationLocked(order)"));
  for(const p of ["orders-list.repository.ts","orders-filtered-page.repository.ts"])
    assert.ok(read("src/features/orders/infrastructure/"+p).includes("quote_proposal:service_order_quote_proposals(status)"));
});

test("descarte em duas etapas persiste tentativa, valida evidência atual e aceita parceiro e assinatura nulos",async()=>{
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const repo=read("src/features/orders/infrastructure/order-terminal-exit.repository.ts");
  const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const sql=read("supabase/migrations-archive/20261208182020_order_disposal_stages_optional_signature_partner.sql");
  assert.ok(dialog.includes("const initiating=!attempt"));
  assert.ok(dialog.includes("await startDisposal(org,orderId,reason)"));
  assert.ok(dialog.includes("getDisposal(org,orderId)"));
  assert.ok(dialog.includes("await cancelDisposal(org,orderId)"));
  assert.ok(dialog.includes('label:"Nenhuma"'));
  assert.ok(dialog.includes('role="partner" defaultWarranty={false}'));
  assert.ok(dialog.includes("setPartnerId(partner.id)"));
  assert.ok(dialog.includes("disposalPartnerId:outcome==="));
  assert.ok(dialog.includes("!invalidStock"));
  assert.doesNotMatch(dialog,/acknowledged|setAcknowledged/);
  assert.ok(actions.includes("awaitingDisposal && <BtnPrimary"));
  assert.ok(page.includes('terminal_pending_kind:attempt?(terminalOutcome==="disposal_confirmed"?"disposal":"unrepaired"):null'));
  for(const name of ["get_order_disposal_v1","start_order_disposal_v1","cancel_order_disposal_v1"])assert.ok(repo.includes(name));
  for(const required of ["drop constraint if exists terminal_disposal_requires_signature","if p_signature_request_id is not null then","if v_partner is not null and not exists(","trg_guard_order_disposal_transition","trg_guard_quote_during_disposal","m.created_at>=a.started_at","set situation_id=a.prior_situation_id","set completed_at=new.completed_at","physical_confirmed' is distinct from 'true'"]) assert.ok(sql.includes(required),required);
  assert.ok((await transformWithEsbuild(dialog,"OrderTerminalExitDialog.tsx",{loader:"tsx"})).code.length>100);
});

test("descarte e devolução compartilham seções, anexo automático e visualizador dos atendimentos",async()=>{
  const dialog=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const viewer=read("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx");
  assert.equal((dialog.match(/<h3[^>]*>Termo e assinaturas/g)||[]).length,1);
  assert.equal((dialog.match(/type="file"/g)||[]).length,1);
  assert.match(dialog,/Evidência de \{isReturn\?"devolução":"descarte"\}/);
  assert.match(dialog,/if\(file\)void upload\(file\)/);
  assert.match(dialog,/evidenceId\?"Trocar":"Adicionar"/);
  assert.doesNotMatch(dialog,/setEvidenceFile|Anexar evidência|OrderImageLightbox/);
  assert.match(dialog,/<UnionWhatsAppMediaViewer\b/);
  assert.match(dialog,/initialRotation=\{isImage\?rotation.degrees:0\}/);
  assert.match(dialog,/onSaveRotation=\{isImage&&rotation.canSave\?rotation.save:undefined\}/);
  assert.match(dialog,/rotatedThumbnailStyle\(rotation.degrees\)/);
  assert.match(dialog,/data-admin-dialog-content/);
  assert.match(dialog,/Instituição destinatária \(opcional\)/);
  assert.match(dialog,/isReturn&&onNotifyCustomer/);
  assert.match(viewer,/Salvar rotação/);
  assert.match(viewer,/Girar imagem 90 graus à esquerda/);
  assert.match(viewer,/Girar imagem 90 graus à direita/);
  assert.ok((await transformWithEsbuild(dialog,"OrderTerminalExitDialog.tsx",{loader:"tsx"})).code.length>100);
});

test("assinatura de OS e encerramentos prepara rascunho no atendimento, com QR e destinatário restrito",async()=>{
 const signature=read("src/features/orders/presentation/OrderSignatureRequestDialog.tsx");
 const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
 const terminal=read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
 const documents=read("src/features/orders/presentation/OrderSignatureRequestsSection.tsx");
 const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
 assert.equal((signature.match(/if \(prepareWhatsAppDraft\) \{/g)||[]).length,2);
 assert.equal((signature.match(/whatsapp_draft:whatsappDraft/g)||[]).length,2);
 assert.match(signature,/!prepareWhatsAppDraft && canSendInvite/);
 assert.match(signature,/!prepareWhatsAppDraft && unionEnabled/);
 assert.match(terminal,/onSignatureDraft\(result.whatsapp_draft,result.link\)/);
 assert.match(page,/initialMessage:draft.message/);
 assert.match(page,/signatureRecipientPhone:draft.phone/);
 assert.match(page,/prepareWhatsAppDraft/);
 assert.match(documents,/prepareWhatsAppDraft/);
 assert.match(documents,/onSignatureDraft\(result.whatsapp_draft,result.link\)/);
 assert.match(modal,/allRecipients.filter/);
 assert.match(modal,/signaturePhones.includes\(phone\)/);
 assert.match(modal,/useState\(Boolean\(signatureLink\)\)/);
 assert.match(modal,/<QRCodeSVG value=\{signatureLink\}/);
 assert.match(modal,/Ocultar QR/);
 assert.match(modal,/Mostrar QR/);
 assert.match(modal,/!next\.source\.signatureLink && reuseDetachedWhatsAppWindow\(next\)/);
 for(const [name,source] of [["signature",signature],["page",page],["terminal",terminal],["documents",documents],["modal",modal]])assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});

test("atendimento de assinatura mantém somente ações necessárias, documentos, QR e reintegração legada segura",async()=>{
 const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
 const docs=read("src/features/orders/presentation/OrderDocumentsPage.tsx");
 const modal=read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const manager=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppWindowManager.ts");
 const popup=read("src/features/whatsapp-channels/presentation/DetachedWhatsAppOrderPage.tsx");
 assert.match(modal,/compactSignatureControls=\{Boolean\(signatureLink\)\}/);
 assert.match(modal,/!signatureLink && canCreateOrder/);
 assert.match(modal,/signature_invite:true/);
 assert.match(modal,/found.signature_next_action==="assume".*operateUnionWhatsAppInbox/);
 assert.match(modal,/const canDetach=!compactWindow && source.kind==="order" && !source.onNotificationSent && !signatureLink/);
 assert.match(modal,/currentSignatureDraft/);
 assert.match(modal,/const conversationBody=signatureLink\?/);
 assert.match(modal,/showSignatureQr&&<aside/);
 assert.match(modal,/Copiar link/);
 assert.match(inbox,/!compactSignatureControls && .*canAction\("return_queue"\)/);
 assert.match(inbox,/!compactSignatureControls && .*canAction\("view_history"\)/);
 assert.match(inbox,/!compactSignatureControls && .*canAction\("manage_contacts"\)/);
 assert.match(inbox,/!compactSignatureControls && .*selected.status === "waiting"/);
 assert.match(inbox,/!compactSignatureControls && .*canSend && !protocolFilter/);
 assert.match(inbox,/canAction\("transfer"\)/);
 assert.match(inbox,/canAction\("finish"\)/);
 assert.match(inbox,/Participantes/);
 assert.match(inbox,/Ver detalhes do contato/);
 assert.match(inbox,/Enviar documento da OS/);
 assert.match(page,/loadWhatsAppDocumentOptions/);
 assert.match(page,/signatureRecipientPhone:draft\.phone,documentOptions:getWhatsAppDocumentOptions\(\),loadDocumentOptions:loadWhatsAppDocumentOptions,prepareDocument:/);
 const signatureOpen=page.slice(page.indexOf("const openSignatureWhatsApp="),page.indexOf("const openOrderWhatsApp ="));
 assert.ok(signatureOpen.includes("openWhatsAppConversation("));
 assert.doesNotMatch(signatureOpen,/await loadWhatsAppDocumentOptions/);
 assert.match(docs,/onSignatureDraft=\{onSignatureDraft\}/);
 assert.match(manager,/signatureLink:context.source.signatureLink/);
 assert.match(manager,/signatureRecipientPhone:context.source.signatureRecipientPhone/);
 assert.match(popup,/signatureExpected&&!signatureContext/);
 assert.match(popup,/event.source!==opener/);
 for(const [name,source,loader] of [["modal",modal,"tsx"],["inbox",inbox,"tsx"],["page",page,"tsx"],["docs",docs,"tsx"],["manager",manager,"ts"],["popup",popup,"tsx"]])assert.ok((await transformWithEsbuild(source,name+"."+loader,{loader})).code);
});

test("workspace da OS sincroniza ciclo de vida confirmado sem recarregar a página",async()=>{
 const migration=read("supabase/migrations-archive/20261208210638_order_workspace_authoritative_lifecycle.sql");
 const details=read("src/features/orders/application/useOrderDetails.ts");
 const page=read("src/features/orders/presentation/OrderDetailsPage.tsx");
 const tab=read("src/features/orders/presentation/TabOrders.tsx");
 const completion=read("src/features/orders/application/useOrderCompletion.ts");
 const resolution=read("src/features/orders/application/useOrderResolution.ts");
 const mutations=read("src/features/orders/application/useOrderListMutations.ts");
 for(const field of ["status_id","situation_id","completed_at","cancelled_at","closure_outcome","return_classification"])assert.ok(migration.includes("'"+field+"', so."+field),field);
 assert.match(migration,/private.can_view_service_order\(service_order.id\)/);
 assert.match(migration,/si.organization_id=so.organization_id/);
 assert.match(details,/useLayoutEffect\(\(\) => \{/);
 assert.match(details,/patchOrderList\?\.\(orderId,patch\)/);
 assert.match(details,/queryClient.cancelQueries\(\{ queryKey: key, exact: true \}/);
 assert.match(details,/if\(isSelected\(\)\)void queryClient.refetchQueries/);
 assert.match(page,/void details.syncConfirmedOrderPatch\(detail.id,\{\s*is_solved:result.outcome/);
 assert.match(page,/equipamento-devolvido-sem-reparo/);
 assert.match(completion,/syncConfirmedOrderPatch\(detail.id,financial\)/);
 assert.match(resolution,/syncConfirmedOrderPatch\(orderId,\{\s*is_solved: true/);
 assert.match(resolution,/syncConfirmedOrderPatch\(orderId,\{\s*is_solved: false/);
 assert.match(mutations,/syncConfirmedOrderPatch\(order.id,\{status_id:cancelledStatus/);
 assert.match(mutations,/syncConfirmedOrderPatch\(order.id,\{situation_id:nextSituationId/);
 assert.match(tab,/openDetail\(order\);\s*if \(onOrderRouteChange\) onOrderRouteChange\(order.id, null\)/);
 assert.match(tab,/detailIsLoading && <OrderDetailsSkeleton/);
 for(const [name,source] of Object.entries({details,page,tab,completion,resolution,mutations}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});
