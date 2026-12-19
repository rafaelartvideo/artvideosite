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
  assert.match(read('src/features/orders/presentation/OrderCompletionPaymentSection.tsx'),/if \(completion.deliveryFromLogistics\) return/);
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
