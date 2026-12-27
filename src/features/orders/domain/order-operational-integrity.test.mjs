import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const read = path => readFileSync(path,'utf8');
const migration = read('supabase/migrations/20261219232707_operational_integrity_audit.sql');

test('order and logistics guards are enforced centrally and use the same order lock',()=>{
  assert.match(migration,/create trigger aa_order_logistics_lifecycle before update on public.service_orders/);
  assert.match(migration,/create trigger ab_logistics_order_lifecycle before insert or update on public.logistics_jobs/);
  assert.match(migration,/select \* into o from public.service_orders where organization_id=new.organization_id and id=new.order_id for update/);
  assert.match(migration,/old.completed_at is null and new.completed_at is not null/);
  assert.match(migration,/new.kind='delivery' and new.status in \('loaded','arrived','delivered'\)/);
  assert.match(migration,/create trigger aa_logistics_displacement_order before insert on public.logistics_displacements/);
  assert.match(migration,/old.is_solved and not new.is_solved/);
  assert.match(migration,/status not in \('received','delivered','cancelled'\)/);
});
test('delivery proof belongs to the assigned driver and arrival, is linked rather than copied and protected',()=>{
  assert.match(migration,/e.profile_id::text\|\|'\/photo-%'/);
  assert.match(migration,/x.created_at>=p_arrived and x.created_at<=coalesce\(p_finished,statement_timestamp\(\)\)/);
  assert.match(migration,/not private.owns_logistics_shift\(old.organization_id,old.shift_id\)/);
  assert.match(migration,/insert into public.media\(organization_id,bucket_id,storage_path/);
  assert.match(migration,/values\(new.organization_id,'logistics-evidence',photo/);
  assert.match(migration,/create trigger aa_protect_order_evidence before delete/);
  assert.match(migration,/media_logistics_evidence_guard.*restrictive/s);
  assert.match(read('src/features/orders/presentation/OrderCompletionPaymentSection.tsx'),/savedMedia\?\.bucket_id !== "logistics-evidence"/);
});
test('existing internal notes retain single field, author comes from authenticated session and documents expose uploader',()=>{
  assert.match(migration,/new.internal_notes is distinct from old.internal_notes/);
  assert.match(migration,/new.internal_notes_saved_by:=auth.uid\(\)/);
  assert.match(migration,/new.internal_notes_saved_at:=old.internal_notes_saved_at/);
  assert.match(read('src/features/orders/presentation/OrderDetailsContent.tsx'),/detail.internal_notes_saved_by_name/);
  assert.match(read('src/features/orders/presentation/OrderInformationSection.tsx'),/FTextarea label="Observações internas" value=\{form.internal_notes\}/);
  assert.match(read('src/features/orders/infrastructure/order-documents.repository.ts'),/uploaded_by_profile:profiles!service_order_situation_media_uploaded_by_fkey/);
  assert.match(read('src/features/orders/presentation/OrderDocumentsPage.tsx'),/Anexado por:/);
  assert.match(read('src/features/orders/application/useOrderCompletion.ts'),/if \(config.logistics_block_reason\) throw/);
});

test("uma identidade de equipamento possui uma única OS ativa; confirmação administrativa mantém evidência do motorista",()=>{
 const sql=read('supabase/migrations/20261220153924_order_identity_and_logistics_confirmation.sql');
 assert.match(sql,/create unique index if not exists service_orders_one_active_equipment/);
 assert.match(sql,/customer_equipment_id is not null and completed_at is null and cancelled_at is null/);
 assert.match(sql,/security invoker/);
 assert.match(sql,/private\.can_access_field_tracking\(old\.organization_id,'field_tracking.manage'\)/);
 assert.match(sql,/private\.logistics_driver_photo\(old\.organization_id,old\.id,old\.shift_id,old\.arrived_at,null\)/);
 assert.match(read('src/features/orders/application/useOrderEditorWorkflow.ts'),/await findActiveEquipmentOrder/);
 assert.match(read('src/features/orders/presentation/OrderActiveWarrantyNotice.tsx'),/Acessar OS existente/);
 assert.match(read('src/features/field-tracking/presentation/LogisticsJobsWorkspace.tsx'),/await advanceJob\(org,active,nextStatus/);
});

test("campos identificadores configuráveis são consistentes no cadastro, na OS e no banco",()=>{
  const migration=readFileSync(new URL("../../../../supabase/migrations/20261220163637_configurable_equipment_identifiers_and_segment_models.sql",import.meta.url),"utf8");
  const repository=readFileSync(new URL("../infrastructure/order-active-warranty.repository.ts",import.meta.url),"utf8");
  const editor=readFileSync(new URL("../application/useOrderEditorWorkflow.ts",import.meta.url),"utf8");
  assert.match(migration,/create unique index order_equipment_identifiers_one_active[\s\S]*where active/);
  assert.match(migration,/after insert or update or delete on public\.service_order_technical_values/);
  assert.match(migration,/check_service_order_return_eligibility_v1\(c\.id\)/);
  assert.match(migration,/'is_identifier',link\.is_identifier/);
  assert.match(repository,/link\.is_identifier/);
  assert.match(editor,/configuredIdentifiers\.length>0/);
});

test("entrega finalizada não exige foto retroativa; comprovante de pagamento permanece obrigatório conforme configuração",()=>{
  const sql=read('supabase/migrations/20261223140500_logistics_completion_evidence.sql');
  const ui=read('src/features/orders/presentation/OrderCompletionPaymentSection.tsx');
  const hook=read('src/features/orders/application/useOrderCompletion.ts');
  assert.match(sql,/status not in \('received','delivered','cancelled'\)/);
  assert.doesNotMatch(sql.split('CREATE OR REPLACE FUNCTION public.get_order_completion_evidence_config_v1')[0],/private\.logistics_driver_photo/);
  assert.match(sql,/v_delivery_required:=false/);
  assert.match(sql,/COALESCE\(v_delivery_required,false\) AND NOT v_logistics_delivered/);
  assert.match(sql,/v_payment_enabled AND COALESCE\(v_payment_required,false\) AND NOT v_covered_free/);
  assert.match(ui,/files.map[\s\S]*?saved.map/);
  assert.match(ui,/savedMedia\?\.bucket_id !== "logistics-evidence"/);
  assert.ok(hook.indexOf('setPaymentProofRequired(config.payment_required') < hook.indexOf('if (config.logistics_block_reason) throw'));
});

test("evidência de entrega manual e do motorista coexistem e a exigência é preservada",()=>{
  const sql=read('supabase/migrations/20261223141000_manual_and_driver_delivery_evidence.sql');
  const ui=read('src/features/orders/presentation/OrderCompletionPaymentSection.tsx');
  assert.match(sql,/v_delivery_required:=NOT v_delivery_waived/);
  assert.match(sql,/v_delivery_required,false\) AND NOT v_delivery_waived/);
  assert.match(sql,/"action":"administrative_correction"/);
  assert.match(sql,/media_file.bucket_id in \('service-images','logistics-evidence'\)/);
  assert.match(ui,/files.map[\s\S]*?saved.map/);
  assert.doesNotMatch(ui,/if \(completion.deliveryFromLogistics\) return/);
});

test("tag de OS solucionada não repete as situações de produto pronto ou entregue",()=>{
  const tag=read('src/features/orders/presentation/OrderLifecycleTag.tsx');
  assert.match(tag,/produto pronto.*produto entregue.*aguardando entrega/);
  assert.match(tag,/status === "solved" && ready/);
  assert.match(tag,/status === "completed" \? "OS concluída"/);
});
