import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const migration=readFileSync(new URL("../../../../supabase/migrations-archive/20261130004232_logistics_reschedule_incidents.sql",import.meta.url),"utf8");
const repo=readFileSync(new URL("../infrastructure/logistics-jobs.repository.ts",import.meta.url),"utf8");
test("rescheduling keeps custody and records previous and new windows",()=>{
 assert.match(migration,/new.status is distinct from old.status or new.shift_id is distinct from old.shift_id/);
 assert.match(migration,/Somente a gestão pode reagendar/);
 assert.match(migration,/'action','rescheduled'/);
 assert.match(migration,/'previous_start',old.window_start,'previous_end',old.window_end/);
 assert.match(repo,/job.window_start===null\?query\.is\("window_start",null\):query\.eq\("window_start",job.window_start\)/);
 assert.match(repo,/job.window_end===null\?query\.is\("window_end",null\):query\.eq\("window_end",job.window_end\)/);
});
test("incidents respect job access and cannot be resolved twice",()=>{
 assert.match(migration,/alter table public.logistics_incidents enable row level security/);
 assert.match(migration,/foreign key\(organization_id,job_id\)/);
 assert.match(migration,/old.resolved_at is not null/);
 assert.match(migration,/new.resolved_by:=auth.uid\(\)/);
 assert.doesNotMatch(migration,/grant delete/i);
});

test("order logistics uses colored status and single dialog navigation for history actions",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const tools=readFileSync(new URL("../presentation/LogisticsJobTools.tsx",import.meta.url),"utf8");
 const evidence=readFileSync(new URL("../presentation/LogisticsEvidence.tsx",import.meta.url),"utf8");
 assert.match(workspace,/motion-safe:animate-ping/);
 assert.match(workspace,/requested:"pending".*received:"success".*cancelled:"danger"/);
 assert.match(workspace,/embeddedAction=\{step as Exclude/);
 assert.match(workspace,/job=\{actionJob\} embedded onBusyChange/);
 assert.match(workspace,/<AdminModalMenu open=\{open\}[^\n]*onBack=/);
 assert.match(workspace,/onAction\("cancel"\)/);
 assert.match(workspace,/event\.actor\?names\[event\.actor\]/);
 assert.match(tools,/if\(embeddedAction\)return content/);
 assert.match(evidence,/embedded\?content:<AdminDialog/);
 assert.match(repo,/job\.status==="requested"\|\|job\.status==="assigned"/);
 assert.match(repo,/advanceJob\(org,job,"cancelled",\{notes:reason\.trim\(\)/);
 assert.match(repo,/eq\("organization_id",org\)\.in\("profile_id"/);
 assert.match(repo,/const orderHistoryFields=fields\+"[^"]*events"/);
});


test("operation details use a full modal with inline evidence navigation and footer actions",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const navigation=readFileSync(new URL("../presentation/NavigationLinks.tsx",import.meta.url),"utf8");
 const driver=readFileSync(new URL("../presentation/DriverPortal.tsx",import.meta.url),"utf8");
 assert.doesNotMatch(workspace,/renderCards\(|border-l-\[3px\]/);
 assert.match(workspace,/headerActions=\{detailView==="details"/);
 assert.match(workspace,/setDetailView\("evidence"\)/);
 assert.match(workspace,/job=\{detail\} embedded onBusyChange/);
 assert.match(workspace,/footer=\{<div[^\n]*Atribuir jornada/);
 assert.doesNotMatch(navigation,/waze/i);
 assert.doesNotMatch(driver,/waze/i);
});

test("coleta sem agendamento aparece na logística e não pode ser atribuída antes de informar período",()=>{
 const sql=readFileSync(new URL("../../../../supabase/migrations-archive/20261215170000_order_automatic_situations.sql",import.meta.url),"utf8");
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const editor=readFileSync(new URL("../../orders/application/useOrderEditorWorkflow.ts",import.meta.url),"utf8");
 const location=readFileSync(new URL("../../orders/presentation/OrderServiceLocationSection.tsx",import.meta.url),"utf8");
 assert.match(sql,/window_start is null and window_end is null and kind='pickup' and order_id is not null and shift_id is null and status in \('requested','cancelled'\)/);
 assert.match(sql,/if v_order.order_intake_mode = ''pickup'' then/);
 assert.match(editor,/const createPickup = !editingOrder && !isDisposal && formState.form.order_intake_mode === "pickup";/);
 assert.match(editor,/pickup_window_start:pickupRequested\?new Date/);
 assert.match(workspace,/Pendente de agendamento/);
 assert.match(workspace,/period\(job\)/);
 assert.match(repo,/status==="assigned"&&!hasLogisticsSchedule\(job\)/);
 assert.match(location,/<FToggle label="Usar endereço cadastrado do cliente"/);
 assert.match(location,/sm:col-span-2/);
 const addressStart=location.indexOf('{!previewAddress && <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">');
 assert.ok(addressStart>=0,"campos manuais em duas colunas aparecem apenas sem endereço cadastrado selecionado");
 const address=location.slice(addressStart,location.indexOf("{children}",addressStart));
 const fields=['label="CEP"','label="Número"','<AddressLocationFields','label="Rua"','label="Complemento"'];
 assert.ok(fields.every((field,i)=>address.indexOf(field)>=0&&(i===0||address.indexOf(field)>address.indexOf(fields[i-1]))));
 const shared=readFileSync(new URL("../../../shared/ui/address/AddressLocationFields.tsx",import.meta.url),"utf8");
 assert.match(shared,/label="Estado \(UF\)"[\s\S]*?label="Cidade"[\s\S]*?label="Bairro"/);
 assert.doesNotMatch(location,/AdminActiveStateButton|OrderAddressSelect/);
});


test("operation and order history render scheduled periods without recursive formatting",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const declaration=workspace.match(/^const period=\(job:LogisticsJob\)=>([^\n]+);$/m);
 assert.ok(declaration,"schedule formatter exists");
 const format=new Function("hasLogisticsSchedule","date","job","return "+declaration[1]);
 const hasSchedule=job=>Boolean(job.window_start&&job.window_end);
 const date=value=>value;
 assert.equal(format(hasSchedule,date,{window_start:"2026-12-15T12:00:00Z",window_end:"2026-12-15T13:00:00Z"}),"2026-12-15T12:00:00Z – 2026-12-15T13:00:00Z");
 assert.equal(format(hasSchedule,date,{window_start:null,window_end:null}),"Pendente de agendamento");
});


test("modal de logística exibe contagem de operações e acompanhamento no rodapé",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const dialog=workspace.slice(workspace.indexOf("function OrderLogisticsDialog("),workspace.indexOf("export function LogisticsJobsWorkspace("));
 const header=dialog.slice(dialog.indexOf("headerActions="),dialog.indexOf("footer="));
 const footer=dialog.slice(dialog.indexOf("footer="),dialog.indexOf("{newJourney&&active?"));
 assert.match(header,/Histórico/);
 assert.match(header,/\{rows\.length\}/);
 assert.doesNotMatch(header,/<LogisticsStatusBadge/);
 assert.match(footer,/step==="request"&&active&&<AdminButton[^>]*>/);
 assert.match(footer,/Acompanhar operação/);
 assert.equal((dialog.match(/Acompanhar operação/g)||[]).length,1);
 assert.doesNotMatch(dialog,/Solicitação registrada\.|setSuccess\(/);
 assert.match(dialog,/aria-label="Status logístico"/);
 assert.match(dialog,/Agendamento de/);
 assert.match(dialog,/Agendamento até/);
 assert.match(dialog,/role="alert"/);
});

 test("edição de operação solicitada mantém a mesma OS e estado",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const editMigration=readFileSync(new URL("../../../../supabase/migrations-archive/20261217193000_edit_requested_logistics.sql",import.meta.url),"utf8");
 assert.match(editMigration,/old.status<>'requested' or old.shift_id is not null/);
 assert.match(editMigration,/'action','edited'/);
 assert.match(editMigration,/'previous_kind',old.kind,'kind',new.kind/);
 assert.match(workspace,/manager&&canEditLogisticsRequest\(active\)/);
 assert.match(workspace,/Editar solicitação/);
 assert.match(workspace,/editLogisticsRequest\(org,editDraft.job/);
 assert.match(repo,/job.status==="requested"&&!job.shift_id&&Boolean\(job.order_id\)/);
 assert.match(repo,/\.eq\("status","requested"\)\.is\("shift_id",null\)/);
 });


test("solicitação cancelada permanece somente no histórico, sem resumo ou badge na OS",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const declaration=workspace.match(/const active=rows\.find\(j=>!terminal\(j\)\);[\s\S]*?const latest=([^;]+);/);
 assert.ok(declaration);
 const select=new Function("rows","terminal",`const active=rows.find(j=>!terminal(j));const delivered=rows.find(j=>j.kind==='delivery'&&j.status==='delivered');return `+declaration[1]);
 const terminal=j=>["received","delivered","cancelled"].includes(j.status);
 const cancelled={status:"cancelled"}, delivered={kind:"delivery",status:"delivered"}, requested={status:"requested"};
 assert.equal(select([cancelled],terminal),undefined);
 assert.equal(select([cancelled,delivered],terminal),delivered);
 assert.match(workspace,/const canCreateRequest=canRequest&&jobs.isSuccess&&!active&&!delivered/);
 assert.match(workspace,/\{canCreateRequest&&<>\s*<FSelect label="Operação"/);
 assert.equal(select([cancelled,requested],terminal),requested);
 assert.equal(select([delivered],terminal),delivered);
 assert.equal(select([],terminal),undefined);
 assert.match(workspace,/Logística\{latest&&<LogisticsStatusBadge/);
 assert.match(workspace,/\{latest&&<section[^>]*aria-label="Status logístico"/);
 assert.match(workspace,/rows\.map\(job=><OrderLogisticsHistoryCard/);
});


test("evidências só aparecem após operação física e cancelamento preserva evidências anteriores",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const evidence=readFileSync(new URL("../presentation/LogisticsEvidence.tsx",import.meta.url),"utf8");
 const declaration=evidence.match(/^export const canShowLogisticsEvidence=\(job:LogisticsJob\)=>([^\n]+);$/m);
 assert.ok(declaration);
 const available=new Function("job","return "+declaration[1]);
 for(const status of ["requested","assigned","cancelled"])assert.equal(available({status}),false);
 for(const status of ["loaded","arrived","collected","received","delivered"])assert.equal(available({status}),true);
 assert.equal(available({status:"cancelled",events:[{status:"arrived"}]}),true);
 assert.match(workspace,/canShowLogisticsEvidence\(active\)&&/);
 assert.match(workspace,/canShowLogisticsEvidence\(job\)&&/);
 assert.match(workspace,/canShowLogisticsEvidence\(detail\)/);
});
test("modal de logística fecha sem trocar etapa e cria jornada com operação vinculada",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const close=workspace.match(/const close=\(\)=>\{[^\n]+/)[0];
 assert.doesNotMatch(close,/setStep|setEditDraft|setActionJobId/);
 assert.match(workspace,/viewKey=\{newJourney/);
 const create=readFileSync(new URL("../presentation/CreateAssignedJourney.tsx",import.meta.url),"utf8");
 assert.match(create,/await createJourney\(org,/);
 assert.match(create,/jobs:\[job.id\]/);
 assert.match(create,/originMode:"gps"/);
});

 test("confirmação direta preserva evidência, deslocamento, recebimento e proteção contra duplicidade",()=>{
 const sql=readFileSync(new URL("../../../../supabase/migrations/20261223140000_logistics_direct_confirmation.sql",import.meta.url),"utf8");
 assert.match(sql,/old.kind='pickup' and old.status in \('assigned','arrived'\) and new.status='collected'/);
 assert.match(sql,/old.kind='delivery' and old.status in \('loaded','arrived'\) and new.status='delivered'/);
 assert.match(sql,/old.kind='pickup' and old.status='collected' and new.status='received'/);
 assert.match(sql,/logistics_displacements/);
 assert.match(sql,/private.owns_logistics_shift/);
 assert.match(sql,/j.kind='delivery' and j.status='delivered'/);
 assert.match(sql,/private.logistics_driver_photo/);
 assert.doesNotMatch(sql,/disable trigger/i);
});

test("gestão só atribui e recebe a coleta; entrega cancelada não trava a OS",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const controls=readFileSync(new URL("../../../shared/ui/admin/AdminFormControls.tsx",import.meta.url),"utf8");
 assert.doesNotMatch(workspace,/retirada na assistência|confirm_order_counter_receipt_v1|Confirmar carregamento|Confirmar chegada/i);
 assert.ok(workspace.includes('return job.kind==="pickup"&&job.status==="collected"?"received":null;'));
 assert.ok(workspace.includes('await uploadEvidence(org,job.id,"photo",await prepareEvidencePhoto(photo));'));
 assert.ok(workspace.includes('submitAction={{label:operationLabels.received'));
 assert.ok(workspace.includes('{active&&!delivered&&manager&&<div className="space-y-3">'));
 assert.ok(controls.includes("if (!submitBlocked) submitAction.onClick();"));
});
test("confirmação única: foto obrigatória, comprovante quando há pagamento na entrega e foto no recebimento",()=>{
 const sql=readFileSync(new URL("../../../../supabase/migrations/20261224190000_logistics_single_confirmation.sql",import.meta.url),"utf8");
 assert.ok(sql.includes("old.status in ('assigned','loaded','arrived') and new.status='delivered'"));
 assert.ok(sql.includes("p_target='delivered' and j.status not in ('assigned','loaded','arrived')"));
 assert.ok(sql.includes("Registre uma foto de evidência da operação antes de confirmar."));
 assert.ok(sql.includes("Anexe a foto do comprovante de pagamento antes de confirmar a entrega."));
 assert.ok(sql.includes("Anexe a foto do recebimento na assistência antes de confirmar."));
 assert.ok(sql.includes("grant insert (collect_payment)"));
 assert.doesNotMatch(sql,/grant[^;]*update \(collect_payment\)/i);
 assert.ok(sql.includes("private.owns_logistics_shift(j.organization_id,j.shift_id) and j.status in ('assigned','loaded','arrived')"));
 assert.doesNotMatch(sql,/última entrega foi cancelada|disable trigger|drop (table|column|function)/i);
});

test("financeiro aceita a evidência da logística reaproveitada pela OS", () => {
  const sql = readFileSync("supabase/migrations/20261225120000_finance_accepts_logistics_evidence.sql", "utf8");
  assert.ok(sql.includes("storage_bucket in ('service-images', 'logistics-evidence')"));
  assert.ok(sql.includes("source_media_id is null and storage_bucket = 'financial-documents'"));
  assert.ok(!/\b(delete|truncate|update)\b/i.test(sql.replace(/--.*$/gm, "")));
});


test("cabeçalho das operações compacto, linhas clicáveis e sem criação de coleta sem OS",()=>{
 const ui=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const fleet=readFileSync(new URL("../presentation/FleetWorkspace.tsx",import.meta.url),"utf8");
 const routes=readFileSync(new URL("../presentation/RoutesWorkspace.tsx",import.meta.url),"utf8");
 const header=ui.slice(ui.indexOf('{scope!=="journey"&&<AdminCard square>'),ui.indexOf('aria-label="Lista de coletas e entregas"'));
 assert.match(header,/AdminCardHeader[\s\S]*?Buscar OS, cliente ou endereço[\s\S]*?Histórico[\s\S]*?<\/AdminCardHeader>/);
 assert.doesNotMatch(ui+routes,/<NewPreorderPickup/);
 assert.doesNotMatch(ui,/>Detalhes<\/AdminButton>/);
 assert.doesNotMatch(fleet.slice(fleet.indexOf('aria-label="Jornadas"')),/>Detalhes<\/AdminButton>/);
 assert.match(ui,/onClick=\{open\}/);
 assert.match(ui,/LinkPreorderPickup org=\{org\} job=\{detail\}/);
});
test("modais usam a mesma largura, ações no header e footer e campos padrão",()=>{
 const ui=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const tools=readFileSync(new URL("../presentation/LogisticsJobTools.tsx",import.meta.url),"utf8");
 const payment=readFileSync(new URL("../presentation/DeliveryPaymentTerms.tsx",import.meta.url),"utf8");
 assert.equal((ui.match(/className=\{logisticsModalClass\} bodyClassName=\{logisticsModalBody\}/g)||[]).length,2);
 assert.match(ui,/headerActions=\{detailView==="details"[\s\S]*?setDetailView\("schedule"\)[\s\S]*?setDetailView\("cancel"\)/);
 assert.match(ui,/footer=\{<div[^\n]*setDetailView\("payment"\)[^\n]*setDetailView\("incident"\)[^\n]*Fechar/);
 assert.match(ui,/text-primary underline underline-offset-2/);
 assert.match(ui,/NavigationLinks destination=\{detail.address\} iconOnly/);
 assert.doesNotMatch(ui,/<h3[^>]*>(Equipamento|Acompanhamento)<\/h3>/);
 assert.match(tools,/<FSelect label="Tipo"/);
 assert.match(tools,/border-t border-border pt-3" aria-label="Histórico de ocorrências"/);
 assert.match(payment,/label="Valor à vista" required/);
 assert.match(payment,/requireCash: true/);
 assert.doesNotMatch(payment,/text-amber-700|Valor à vista \(opcional\)/);
 assert.match(repo,/if\(input.collect_payment\)requireDeliveryValues\(input\)/);
});
