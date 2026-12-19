-- Operational integrity: author stamps, logistics lifecycle and canonical driver evidence.
-- Historical OSes are not rewritten; only future mutations are guarded.
alter table public.service_orders add column if not exists internal_notes_saved_at timestamptz,
 add column if not exists internal_notes_saved_by uuid,
 add column if not exists internal_notes_saved_by_name text;

create or replace function private.stamp_order_internal_notes()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (tg_op='INSERT' and nullif(btrim(new.internal_notes),'') is not null)
    or (tg_op='UPDATE' and new.internal_notes is distinct from old.internal_notes) then
  new.internal_notes_saved_at:=statement_timestamp();
  new.internal_notes_saved_by:=auth.uid();
  select full_name into new.internal_notes_saved_by_name from public.profiles where id=auth.uid();
 elsif tg_op='UPDATE' then
  new.internal_notes_saved_at:=old.internal_notes_saved_at;
  new.internal_notes_saved_by:=old.internal_notes_saved_by;
  new.internal_notes_saved_by_name:=old.internal_notes_saved_by_name;
 else
  new.internal_notes_saved_at:=null;new.internal_notes_saved_by:=null;new.internal_notes_saved_by_name:=null;
 end if;
 return new;
end $$;
revoke all on function private.stamp_order_internal_notes() from public,anon,authenticated;
create trigger zz_stamp_order_internal_notes before insert or update on public.service_orders
for each row execute function private.stamp_order_internal_notes();

-- A valid photo belongs to the assigned driver, this job, and this arrival.
create or replace function private.logistics_driver_photo(p_org uuid,p_job uuid,p_shift uuid,p_arrived timestamptz,p_finished timestamptz)
returns text language sql stable security definer set search_path='' as $$
 select x.name from storage.objects x
 join public.logistics_shifts s on s.id=p_shift and s.organization_id=p_org
 join public.logistics_drivers d on d.id=s.driver_id and d.organization_id=p_org
 join public.employees e on e.id=d.employee_id and e.organization_id=p_org
 where x.bucket_id='logistics-evidence' and x.name like p_org::text||'/'||p_job::text||'/'||e.profile_id::text||'/photo-%'
 and x.created_at>=p_arrived and x.created_at<=coalesce(p_finished,statement_timestamp())
 order by x.created_at desc,x.name limit 1
$$;
revoke all on function private.logistics_driver_photo(uuid,uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated;

create table private.order_logistics_counter_receipts(
 job_id uuid primary key references public.logistics_jobs(id) on delete restrict,
 organization_id uuid not null, service_order_id uuid not null,
 evidence_link_id uuid not null references public.service_order_situation_media(id) on delete restrict,
 recipient text not null, reason text not null,
 confirmed_by uuid not null, confirmed_at timestamptz not null default now()
);
revoke all on private.order_logistics_counter_receipts from public,anon,authenticated;
alter table private.order_logistics_counter_receipts enable row level security;

create or replace function public.confirm_order_counter_receipt_v1(p_org uuid,p_order uuid,p_job uuid,p_evidence uuid,p_recipient text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare o public.service_orders; j public.logistics_jobs;
begin
 if auth.uid() is null or not private.can_view_service_order(p_order)
 or not private.has_effective_organization_permission(p_org,'orders.complete')
 or not private.can_access_field_tracking(p_org,'field_tracking.manage') then
 raise exception 'Sem permissão para confirmar retirada.' using errcode='42501';end if;
 if length(btrim(coalesce(p_recipient,''))) not between 3 and 200 or length(btrim(coalesce(p_reason,''))) not between 3 and 1000 then
 raise exception 'Informe recebedor e motivo da retirada.' using errcode='23514';end if;
 select * into o from public.service_orders where organization_id=p_org and id=p_order for update;
 if not found or o.completed_at is not null or o.cancelled_at is not null or (not o.is_solved and coalesce(private.active_order_exit_kind(p_org,p_order),'')<>'unrepaired') then raise exception 'OS indisponível para retirada.' using errcode='23514';end if;
 select * into j from public.logistics_jobs where organization_id=p_org and order_id=p_order and kind='delivery' order by created_at desc,id desc limit 1;
 if not found or j.id<>p_job or j.status<>'cancelled' or j.loaded_at is not null
 or exists(select 1 from public.logistics_jobs where organization_id=p_org and order_id=p_order and status not in ('received','delivered','cancelled'))
 then raise exception 'Regularize a operação logística e a posse antes de confirmar a retirada.' using errcode='23514';end if;
 if not exists(select 1 from public.service_order_situation_media a join public.media m on m.id=a.media_id and m.organization_id=a.organization_id
 join public.attachment_types t on t.id=a.attachment_type_id and t.organization_id=a.organization_id
 where a.id=p_evidence and a.organization_id=p_org and a.service_order_id=p_order and a.situation_id is null and a.created_at>=j.finished_at
 and m.bucket_id='service-images' and m.mime_type like 'image/%'
 and lower(btrim(t.name)) in ('evidência de entrega','evidencia de entrega','evidência de devolução')) then
 raise exception 'Anexe uma nova foto de evidência da retirada nos documentos da OS.' using errcode='23514';end if;
 insert into private.order_logistics_counter_receipts(job_id,organization_id,service_order_id,evidence_link_id,recipient,reason,confirmed_by)
 values(p_job,p_org,p_order,p_evidence,btrim(p_recipient),btrim(p_reason),auth.uid());
 insert into public.organization_audit_logs(organization_id,actor_user_id,actor_name_snapshot,action,operation,entity_type,entity_id,table_name,module_key,context_type,context_id,source,changed_fields,row_snapshot,metadata)
 values(p_org,auth.uid(),(select full_name from public.profiles where id=auth.uid()),'logistics.counter_receipt','insert','logistics_jobs',p_job::text,'logistics_jobs','field_tracking','service_order',p_order::text,'authenticated_user','{}',jsonb_build_object('recipient',btrim(p_recipient),'reason',btrim(p_reason),'evidence_link_id',p_evidence),'{}');
end $$;
revoke all on function public.confirm_order_counter_receipt_v1(uuid,uuid,uuid,uuid,text,text) from public,anon;
grant execute on function public.confirm_order_counter_receipt_v1(uuid,uuid,uuid,uuid,text,text) to authenticated;

create or replace function private.order_logistics_completion_error(p_org uuid,p_order uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare j public.logistics_jobs;
begin
 if exists(select 1 from public.logistics_jobs where organization_id=p_org and order_id=p_order and status not in ('received','delivered','cancelled')) then
  return 'Confirme o recebimento ou a entrega na logística antes de concluir a OS.';
 end if;
 select * into j from public.logistics_jobs where organization_id=p_org and order_id=p_order and kind='delivery'
 order by created_at desc,id desc limit 1;
 if found then
  if j.status='cancelled' and exists(select 1 from private.order_logistics_counter_receipts c where c.job_id=j.id and c.organization_id=p_org and c.service_order_id=p_order) then return null;end if;
  if j.status<>'delivered' then return 'A última entrega foi cancelada. Reagende ou confirme a retirada na assistência.';end if;
  if private.logistics_driver_photo(p_org,j.id,j.shift_id,j.arrived_at,j.finished_at) is null then
   return 'A entrega precisa da evidência registrada pelo motorista responsável.';
  end if;
 end if;
 return null;
end $$;
revoke all on function private.order_logistics_completion_error(uuid,uuid) from public,anon,authenticated;

create or replace function private.guard_order_logistics_lifecycle()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_error text;
begin
 -- Serialize lifecycle changes with logistics: job mutations lock the same OS row.
 if old.completed_at is null and new.completed_at is not null then
  v_error:=private.order_logistics_completion_error(new.organization_id,new.id);
  if v_error is not null then raise exception '%',v_error using errcode='23514'; end if;
  if exists(select 1 from public.service_order_part_requests r where r.organization_id=new.organization_id and r.service_order_id=new.id and r.status='PENDING') then
   raise exception 'Regularize as solicitações de peças pendentes antes de concluir.' using errcode='23514';
  end if;
  if exists(select 1 from public.service_order_part_request_items i join public.service_order_part_requests r on r.id=i.request_id and r.organization_id=i.organization_id
   where r.organization_id=new.organization_id and r.service_order_id=new.id and i.return_pending_quantity>0) then
   raise exception 'Confirme o retorno das peças pendentes antes de concluir.' using errcode='23514';
  end if;
 end if;
 if old.cancelled_at is null and new.cancelled_at is not null and exists(
  select 1 from public.logistics_jobs where organization_id=new.organization_id and order_id=new.id and status not in ('received','delivered','cancelled')) then
  raise exception 'Regularize a operação logística antes de cancelar a OS.' using errcode='23514';
 end if;
 if old.is_solved and not new.is_solved and exists(
  select 1 from public.logistics_jobs where organization_id=new.organization_id and order_id=new.id and kind='delivery' and status in ('loaded','arrived','delivered')) then
  raise exception 'Não é possível desfazer a solução depois de iniciar a entrega. Regularize a posse do equipamento.' using errcode='23514';
 end if;
 if (old.is_solved is distinct from true and new.is_solved=true)
    or (old.equipment_received_at is null and new.equipment_received_at is not null) then
  if exists(select 1 from public.logistics_jobs where organization_id=new.organization_id and order_id=new.id and kind='pickup' and status not in ('received','cancelled')) then
   raise exception 'Aguarde o recebimento da coleta na assistência.' using errcode='23514';
  end if;
 end if;
 return new;
end $$;
revoke all on function private.guard_order_logistics_lifecycle() from public,anon,authenticated;
create trigger aa_order_logistics_lifecycle before update on public.service_orders
for each row execute function private.guard_order_logistics_lifecycle();

create or replace function private.guard_logistics_order_lifecycle()
returns trigger language plpgsql security definer set search_path='' as $$
declare o public.service_orders; v_exit text; v_changed boolean;
begin
 if new.order_id is null then return new;end if;
 -- Acquire the order row lock even on an insert, link or reschedule.
 select * into o from public.service_orders where organization_id=new.organization_id and id=new.order_id for update;
 if not found then raise exception 'OS indisponível nesta empresa.' using errcode='23514';end if;
 if tg_op='INSERT' then v_changed:=true;
 else v_changed:=new.status is distinct from old.status or new.order_id is distinct from old.order_id or new.kind is distinct from old.kind;end if;
 if (o.completed_at is not null or o.cancelled_at is not null) then
  if tg_op='UPDATE' and new.status='cancelled' and old.status in ('requested','assigned') then return new;end if;
  raise exception 'Não é permitido alterar a logística de uma OS encerrada.' using errcode='23514';
 end if;
 if v_changed and new.status not in ('cancelled','received','delivered') and exists(select 1 from private.order_logistics_counter_receipts c where c.organization_id=o.organization_id and c.service_order_id=o.id) then
 raise exception 'A retirada na assistência já foi confirmada.' using errcode='23514';end if;
 v_exit:=private.active_order_exit_kind(o.organization_id,o.id);
 if tg_op='INSERT' and exists(select 1 from public.logistics_jobs j where j.organization_id=o.organization_id and j.order_id=o.id and j.kind='delivery' and j.status='delivered') then
 raise exception 'A entrega desta OS já foi confirmada. Use o fluxo de retorno para um novo atendimento.' using errcode='23514';end if;
 if v_changed and new.kind='delivery' and new.status in ('loaded','arrived','delivered') then
  if not o.is_solved and coalesce(v_exit,'')<>'unrepaired' and not exists(
    select 1 from public.service_order_quote_proposals q where q.organization_id=o.organization_id and q.service_order_id=o.id and q.status='rejected' and q.applied_at is null) then
   raise exception 'Solucione a OS ou autorize formalmente a devolução sem reparo antes de iniciar a entrega.' using errcode='23514';
  end if;
  if cardinality(o.equipment_provisional_fields)>0 and o.equipment_received_at is null then
   raise exception 'Confirme o recebimento do equipamento antes de iniciar a entrega.' using errcode='23514';
  end if;
  if v_exit='disposal' then raise exception 'Esta OS está em fluxo de descarte.' using errcode='23514';end if;
 end if;
 if v_changed and new.kind='pickup' and new.status not in ('cancelled','received') and (o.is_solved or v_exit is not null) then
  raise exception 'A coleta não é compatível com o estado atual da OS.' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function private.guard_logistics_order_lifecycle() from public,anon,authenticated;
create trigger ab_logistics_order_lifecycle before insert or update on public.logistics_jobs
for each row execute function private.guard_logistics_order_lifecycle();

-- Driver owns actual field confirmation; management retains planning/warehouse receipt.
create or replace function private.require_driver_operation_photo()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status is distinct from old.status and new.status in ('arrived','collected','delivered') then
  if not private.owns_logistics_shift(old.organization_id,old.shift_id) then
   raise exception 'Somente o motorista responsável pode confirmar esta etapa.' using errcode='42501';
  end if;
  if not exists(select 1 from public.logistics_displacements where organization_id=old.organization_id and job_id=old.id and shift_id=old.shift_id) then
   raise exception 'Inicie o deslocamento antes de confirmar a operação.' using errcode='23514';
  end if;
  if new.status in ('collected','delivered') and private.logistics_driver_photo(old.organization_id,old.id,old.shift_id,old.arrived_at,null) is null then
   raise exception 'Registre uma foto de evidência da operação antes de confirmar.' using errcode='23514';
  end if;
 end if;
 return new;
end $$;

-- Protect canonical evidence from application-level deletion; original remains in private storage.
create or replace function private.protect_order_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.order_logistics_counter_receipts where evidence_link_id=old.id)
 or exists(select 1 from public.media where id=old.media_id and organization_id=old.organization_id and bucket_id='logistics-evidence')
 or exists(select 1 from public.service_orders o join public.attachment_types t on t.id=old.attachment_type_id and t.organization_id=o.organization_id
   where o.id=old.service_order_id and o.organization_id=old.organization_id and o.completed_at is not null
   and lower(btrim(t.name)) in ('comprovante de pagamento','evidência de entrega','evidencia de entrega','evidência de devolução','evidência de descarte')) then
  raise exception 'Evidência vinculada a uma operação confirmada não pode ser removida.' using errcode='23514';
 end if;
 return old;
end $$;
revoke all on function private.protect_order_evidence() from public,anon,authenticated;
create trigger aa_protect_order_evidence before delete on public.service_order_situation_media for each row execute function private.protect_order_evidence();

-- Reference original photo without a second upload.
alter table public.financial_attachments drop constraint financial_attachments_storage_bucket_check;
alter table public.financial_attachments add constraint financial_attachments_storage_bucket_check check(storage_bucket in ('financial-documents','service-images','logistics-evidence'));

create or replace function private.link_confirmed_logistics_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
declare photo text; mid uuid; tid uuid; typ text; driver uuid; obj storage.objects;
begin
 if new.kind<>'delivery' or new.status<>'delivered' or old.status='delivered' or new.order_id is null then return new;end if;
 photo:=private.logistics_driver_photo(new.organization_id,new.id,new.shift_id,new.arrived_at,new.finished_at);
 if photo is null then raise exception 'Evidência válida do motorista não encontrada.' using errcode='23514';end if;
 select * into obj from storage.objects where bucket_id='logistics-evidence' and name=photo;
 driver:=split_part(photo,'/',3)::uuid;
 typ:=case when private.active_order_exit_kind(new.organization_id,new.order_id)='unrepaired' then 'Evidência de devolução' else 'Evidência de entrega' end;
 insert into public.attachment_types(organization_id,name,is_active) values(new.organization_id,typ,true)
 on conflict(organization_id,lower(btrim(name))) do update set is_active=true returning id into tid;
 insert into public.media(organization_id,bucket_id,storage_path,file_name,mime_type,file_size,uploaded_by,created_at)
 values(new.organization_id,'logistics-evidence',photo,'Evidência de entrega.'||split_part(photo,'.',2),
  obj.metadata->>'mimetype',nullif(obj.metadata->>'size','')::bigint,driver,obj.created_at)
 on conflict(bucket_id,storage_path) do nothing returning id into mid;
 if mid is null then select id into mid from public.media where organization_id=new.organization_id and bucket_id='logistics-evidence' and storage_path=photo;end if;
 if not exists(select 1 from public.service_order_situation_media where organization_id=new.organization_id and service_order_id=new.order_id and media_id=mid and attachment_type_id=tid) then
  insert into public.service_order_situation_media(organization_id,service_order_id,media_id,attachment_type_id,uploaded_by,created_at)
  values(new.organization_id,new.order_id,mid,tid,driver,obj.created_at);
 end if;
 return new;
end $$;
revoke all on function private.link_confirmed_logistics_evidence() from public,anon,authenticated;
create trigger zz_link_confirmed_logistics_evidence after update of status on public.logistics_jobs for each row execute function private.link_confirmed_logistics_evidence();



create or replace function private.can_read_linked_logistics_evidence(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(
  select 1 from public.media m where m.bucket_id='logistics-evidence' and m.storage_path=p_name
   and (exists(select 1 from public.service_order_situation_media a where a.media_id=m.id and a.organization_id=m.organization_id
      and private.can_view_service_order(a.service_order_id) and private.has_effective_organization_permission(a.organization_id,'orders.section.images'))
    or exists(select 1 from public.financial_attachments f where f.source_media_id=m.id and f.organization_id=m.organization_id
      and (private.can_access_finance(f.organization_id,'finance.documents.view') or private.can_access_finance(f.organization_id,'finance.documents.manage'))
      and private.can_view_financial_entry(f.organization_id,f.financial_entry_id))))
$$;
revoke all on function private.can_read_linked_logistics_evidence(text) from public,anon;
grant execute on function private.can_read_linked_logistics_evidence(text) to authenticated;
create policy media_logistics_evidence_guard on public.media as restrictive for select to authenticated
using(bucket_id<>'logistics-evidence' or private.can_read_linked_logistics_evidence(storage_path));


CREATE OR REPLACE FUNCTION private.logistics_evidence_access(p_name text, p_write boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/((photo|label)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and ((not p_write and private.can_read_linked_logistics_evidence(p_name)) or exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (
  split_part(p_name,'/',3)=(select auth.uid())::text
  and ((private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')) or private.owns_logistics_shift(j.organization_id,j.shift_id))
  and ((j.status='arrived' and private.owns_logistics_shift(j.organization_id,j.shift_id)) or (split_part(p_name,'/',4) like 'label-%' and j.status in ('requested','assigned','loaded') and private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')))
 ))))
$function$;

CREATE OR REPLACE FUNCTION private.sync_order_delivery_evidence_to_finance_v1(p_organization_id uuid, p_service_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF p_organization_id IS NULL OR p_service_order_id IS NULL THEN RETURN; END IF;
  INSERT INTO public.financial_attachments (
    organization_id,financial_entry_id,financial_settlement_id,
    attachment_type,file_name,storage_path,mime_type,size_bytes,
    created_by,created_at,storage_bucket,source_media_id,source_document_kind
  )
  SELECT entry.organization_id,entry.id,NULL,
    'other',media_file.file_name,media_file.storage_path,media_file.mime_type,media_file.file_size,
    source_doc.uploaded_by,source_doc.created_at,media_file.bucket_id,media_file.id,'delivery_evidence'
  FROM public.financial_entries entry
  JOIN public.service_order_situation_media source_doc
    ON source_doc.service_order_id::text=entry.origin_reference
   AND source_doc.organization_id=entry.organization_id
  JOIN public.attachment_types type_of_doc
    ON type_of_doc.id=source_doc.attachment_type_id
   AND type_of_doc.organization_id=entry.organization_id
  JOIN public.media media_file
    ON media_file.id=source_doc.media_id
   AND media_file.organization_id=entry.organization_id
  WHERE entry.organization_id=p_organization_id
    AND entry.entry_type='receivable'
    AND entry.origin_type='service_order'
    AND entry.origin_reference=p_service_order_id::text
    AND source_doc.situation_id IS NULL
    AND lower(btrim(type_of_doc.name)) IN (
      'evidência de entrega','evidencia de entrega','comprovante de entrega do equipamento'
    )
    AND media_file.bucket_id in ('service-images','logistics-evidence')
    AND btrim(media_file.storage_path)<>''
  ON CONFLICT (storage_path) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION private.require_order_payment_proof_before_completion_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_payment_enabled boolean := true; v_delivery_enabled boolean := false;
        v_payment_required boolean := false; v_delivery_required boolean := false;
        v_covered_free boolean;
BEGIN
  if current_setting('app.special_order_exit',true)='true'
    and new.closure_outcome in ('disposal_confirmed','returned_unrepaired')
    then return new; end if;

  if exists(select 1 from public.service_types st where st.id=new.service_type_id and st.organization_id=new.organization_id and st.is_disposal) then return new; end if;

  -- Sem pagamento na devolução; evidência de entrega obrigatória mesmo se o tipo a desabilitar.
  IF new.closure_outcome='rejected_quote_return' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.service_order_situation_media a
      JOIN public.attachment_types t ON t.id=a.attachment_type_id
        AND t.organization_id=new.organization_id
      JOIN public.media m ON m.id=a.media_id AND m.organization_id=new.organization_id
      WHERE a.organization_id=new.organization_id AND a.service_order_id=new.id
        AND a.situation_id IS NULL
        AND lower(btrim(t.name)) IN ('evidência de entrega','evidencia de entrega')
        AND m.bucket_id in ('service-images','logistics-evidence') AND nullif(m.storage_path,'') IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Anexe a evidência de entrega antes de finalizar a devolução.' USING errcode='23514';
    END IF;
    RETURN new;
  END IF;
  SELECT COALESCE(t.enable_payment_proof_on_completion,true),
         COALESCE(t.enable_delivery_evidence_on_completion,false)
  INTO v_payment_enabled,v_delivery_enabled
  FROM public.service_types t WHERE t.id=new.service_type_id AND t.organization_id=new.organization_id;
  v_payment_enabled := COALESCE(v_payment_enabled,true);
  v_delivery_enabled := COALESCE(v_delivery_enabled,false);
  SELECT COALESCE(c.require_payment_proof_on_completion,false),
         COALESCE(c.require_delivery_evidence_on_completion,false)
  INTO v_payment_required,v_delivery_required
  FROM public.organization_company_settings c WHERE c.organization_id=new.organization_id;
  v_covered_free := new.return_root_id IS NOT NULL
       AND new.return_classification IN ('covered','courtesy')
       AND COALESCE(new.final_total,0)=0;

  IF v_payment_enabled AND COALESCE(v_payment_required,false) AND NOT v_covered_free
     AND NOT EXISTS (
       SELECT 1 FROM public.service_order_situation_media attachment
       JOIN public.attachment_types classification ON classification.id=attachment.attachment_type_id
         AND classification.organization_id=new.organization_id
       JOIN public.media media_file ON media_file.id=attachment.media_id
         AND media_file.organization_id=new.organization_id
       WHERE attachment.service_order_id=new.id
         AND attachment.organization_id=new.organization_id
         AND attachment.situation_id IS NULL
         AND lower(btrim(classification.name))='comprovante de pagamento'
         AND media_file.bucket_id='service-images'
         AND nullif(media_file.storage_path,'') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Anexe o comprovante de pagamento antes de concluir a OS.' USING errcode='23514';
  END IF;

  IF v_delivery_enabled AND COALESCE(v_delivery_required,false)
     AND NOT EXISTS (
       SELECT 1 FROM public.service_order_situation_media attachment
       JOIN public.attachment_types classification ON classification.id=attachment.attachment_type_id
         AND classification.organization_id=new.organization_id
       JOIN public.media media_file ON media_file.id=attachment.media_id
         AND media_file.organization_id=new.organization_id
       WHERE attachment.service_order_id=new.id
         AND attachment.organization_id=new.organization_id
         AND attachment.situation_id IS NULL
         AND lower(btrim(classification.name)) IN ('evidência de entrega','evidencia de entrega')
         AND media_file.bucket_id in ('service-images','logistics-evidence')
         AND nullif(media_file.storage_path,'') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Anexe a evidência de entrega antes de concluir a OS.' USING errcode='23514';
  END IF;
  RETURN new;
END; $function$;

CREATE OR REPLACE FUNCTION public.close_rejected_quote_return_v1(p_organization_id uuid, p_order_id uuid, p_recipient_name text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.service_orders%rowtype;
  v_quote public.service_order_quote_proposals%rowtype;
  v_user uuid := (SELECT auth.uid());
  v_name text := btrim(COALESCE(p_recipient_name,''));
  v_notes text := btrim(COALESCE(p_notes,''));
BEGIN
  IF v_user IS NULL OR NOT private.is_organization_member(p_organization_id)
    OR NOT private.is_organization_module_enabled(p_organization_id,'orders')
    OR NOT private.has_effective_organization_permission(p_organization_id,'orders.complete') THEN
    RAISE EXCEPTION 'Sem permissão para finalizar a devolução.' USING errcode='42501';
  END IF;
  IF char_length(v_name)<3 OR char_length(v_name)>180 OR char_length(v_notes)>2000 THEN
    RAISE EXCEPTION 'Informe o responsável pela retirada (3 a 180 caracteres) e observações de até 2000 caracteres.'
      USING errcode='22023';
  END IF;
  SELECT * INTO v_order FROM public.service_orders
   WHERE id=p_order_id AND organization_id=p_organization_id FOR UPDATE;
  IF NOT FOUND OR v_order.cancelled_at IS NOT NULL OR v_order.completed_at IS NOT NULL
    OR v_order.is_solved OR (v_order.return_root_id IS NOT NULL AND v_order.return_classification='analysis') THEN
    RAISE EXCEPTION 'Esta OS não está disponível para devolução.' USING errcode='23514';
  END IF;
  SELECT * INTO v_quote FROM public.service_order_quote_proposals
   WHERE organization_id=p_organization_id AND service_order_id=p_order_id FOR UPDATE;
  IF NOT FOUND OR v_quote.status<>'rejected'
     OR NULLIF(btrim(COALESCE(v_quote.rejection_reason,'')),'') IS NULL THEN
    RAISE EXCEPTION 'É necessário um orçamento reprovado, com motivo registrado.' USING errcode='23514';
  END IF;
  -- Um orçamento já aplicado pode ter gerado execução/peças: exigir tratamento manual.
  IF v_quote.applied_at IS NOT NULL THEN
    RAISE EXCEPTION 'Este orçamento já foi aplicado à execução. Revise os itens antes de devolver.' USING errcode='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.financial_entries f
     WHERE f.organization_id=p_organization_id AND f.origin_type='service_order'
       AND f.origin_reference=p_order_id::text
       AND f.approval_status NOT IN ('cancelled','reversed')) THEN
    RAISE EXCEPTION 'Esta OS possui títulos financeiros vinculados. Regularize os valores antes da devolução.' USING errcode='23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.service_order_situation_media a
    JOIN public.attachment_types t ON t.id=a.attachment_type_id AND t.organization_id=p_organization_id
    JOIN public.media m ON m.id=a.media_id AND m.organization_id=p_organization_id
    WHERE a.organization_id=p_organization_id AND a.service_order_id=p_order_id
      AND a.situation_id IS NULL
      AND lower(btrim(t.name)) IN ('evidência de entrega','evidencia de entrega')
      AND m.bucket_id in ('service-images','logistics-evidence') AND nullif(m.storage_path,'') IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Anexe a evidência de entrega antes de finalizar a devolução.' USING errcode='23514';
  END IF;
  PERFORM set_config('app.return_rejected_quote','true',true);
  UPDATE public.service_orders
     SET completed_at=now(),completed_by=v_user,closure_outcome='rejected_quote_return'
   WHERE id=p_order_id AND organization_id=p_organization_id;
  PERFORM set_config('app.return_rejected_quote','',true);
  UPDATE public.financial_losses SET status='confirmed', confirmed_at=now()
   WHERE organization_id=p_organization_id AND source_id=v_quote.id AND quote_version=v_quote.version
     AND status='pending_return';
  INSERT INTO public.service_order_history_notes(
    organization_id,service_order_id,author_id,content)
  VALUES (p_organization_id,p_order_id,v_user,
    'Equipamento devolvido após reprovação do orçamento v'||v_quote.version||
    '. Motivo: '||v_quote.rejection_reason||'. Recebido por: '||v_name||
    CASE WHEN v_notes<>'' THEN '. Observações: '||v_notes ELSE '' END);
  RETURN jsonb_build_object('id',p_order_id,'completed',true,'outcome','rejected_quote_return');
END; $function$;

CREATE OR REPLACE FUNCTION public.complete_order_terminal_exit_v1(p_organization_id uuid, p_order_id uuid, p_outcome text, p_signature_request_id uuid, p_evidence_media_id uuid, p_reason text, p_stock_decisions jsonb DEFAULT '[]'::jsonb, p_disposal_partner_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_order public.service_orders%rowtype;
 v_signature public.document_signature_requests%rowtype;
 v_now timestamptz:=now();
 v_outcome text:=btrim(coalesce(p_outcome,''));
 v_doc_type text;
 v_attachment_type text;
 v_situation_id uuid;
 v_partner uuid;
 v_closure_id uuid;
 v_movement_id uuid;
 v_part record;
 v_stock_item jsonb;
 v_stock_state text;
 v_return_qty numeric;
 v_count integer:=0;
 v_total_return numeric:=0;
 v_stock_snapshot jsonb;
begin
 if auth.uid() is null
 or not private.has_effective_organization_permission(p_organization_id,'orders.complete')
 or not private.is_organization_member(p_organization_id)
 then raise exception 'Você não tem permissão para encerrar esta OS.' using errcode='42501'; end if;
 if v_outcome not in ('disposal_confirmed','returned_unrepaired') then
  raise exception 'Tipo de encerramento não suportado.' using errcode='22023'; end if;
 if length(btrim(coalesce(p_reason,'')))<8 then
  raise exception 'Informe um motivo de encerramento com pelo menos 8 caracteres.' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_stock_decisions,'[]'::jsonb))<>'array' then
  raise exception 'Informe a conferência de peças em formato válido.' using errcode='22023'; end if;
 select * into v_order from public.service_orders
 where id=p_order_id and organization_id=p_organization_id for update;
 if not found then raise exception 'OS não encontrada nesta empresa.' using errcode='P0002'; end if;
 if v_order.completed_at is not null or v_order.cancelled_at is not null then
  raise exception 'A OS já foi concluída ou cancelada.' using errcode='22023'; end if;
 if exists(select 1 from public.service_order_terminal_closures c where c.service_order_id=p_order_id) then
  raise exception 'Esta OS já possui um encerramento registrado.' using errcode='23505'; end if;

 -- Um orçamento rejeitado deve usar o mesmo fechamento assinado, sem aplicar
 -- itens comerciais nem contornar compromissos financeiros anteriores.
 if v_outcome='returned_unrepaired' then
  if exists(select 1 from public.service_order_quote_proposals q
      where q.organization_id=p_organization_id and q.service_order_id=p_order_id
        and q.applied_at is not null) then
   raise exception 'O orçamento já foi aplicado à execução. Revise os itens antes de devolver.' using errcode='23514';
  end if;
  if exists(select 1 from public.financial_entries f
      where f.organization_id=p_organization_id and f.origin_type='service_order'
        and f.origin_reference=p_order_id::text
        and f.approval_status is distinct from 'cancelled'
        and f.approval_status is distinct from 'reversed') then
   raise exception 'Esta OS possui títulos financeiros. Regularize antes da devolução.' using errcode='23514';
  end if;
 end if;

 v_doc_type:=case v_outcome when 'disposal_confirmed' then 'TERMO_DESCARTE'
   else 'TERMO_DEVOLUCAO_SEM_REPARO' end;
 v_attachment_type:=case v_outcome when 'disposal_confirmed' then 'evidência de descarte'
   else 'evidência de devolução' end;
 if p_signature_request_id is not null then
 select r.* into v_signature
 from public.document_signature_requests r
 join public.print_templates t on t.id=r.print_template_id and t.organization_id=r.organization_id
 where r.id=p_signature_request_id and r.organization_id=p_organization_id
 and r.service_order_id=p_order_id and r.status='signed'
 and r.signed_at is not null and r.final_pdf_storage_path is not null
 and r.final_pdf_hash is not null and t.document_type=v_doc_type
 and t.require_external_signature=true and t.require_employee_signature=true;
 if not found then raise exception
  'O termo deste encerramento precisa estar assinado pelo cliente e pela assistência, com PDF finalizado.'
  using errcode='23514'; end if;
 end if;

 if not exists(
  select 1 from public.service_order_situation_media a
  join public.attachment_types t on t.id=a.attachment_type_id and t.organization_id=p_organization_id
  join public.media m on m.id=a.media_id and m.organization_id=p_organization_id
  where a.organization_id=p_organization_id and a.service_order_id=p_order_id
    and a.situation_id is null and a.media_id=p_evidence_media_id
    and lower(btrim(t.name))=v_attachment_type
    and m.bucket_id in ('service-images','logistics-evidence') and nullif(m.storage_path,'') is not null
 ) then raise exception 'Anexe a evidência correspondente antes de confirmar o encerramento.' using errcode='23514'; end if;

 if v_outcome='disposal_confirmed' then
  v_partner:=p_disposal_partner_id;
  if v_partner is not null and not exists(
    select 1 from public.entities e join public.entity_roles role on role.entity_id=e.id
      where e.id=v_partner and e.organization_id=p_organization_id and e.is_active
        and role.role='partner' and role.is_active
  ) then raise exception 'Informe uma instituição destinatária cadastrada como Parceiro.' using errcode='23503'; end if;
 end if;

 -- Na UI cada saída efetiva terá uma decisão: recuperada, instalada, danificada ou não recuperada.
 -- A ação não altera o estoque se não houver confirmação explícita de TODAS as peças.
 for v_part in
  select inventory_item_id,
    round(sum(case when movement_type='OUT' then quantity else -quantity end),3) qty
  from public.inventory_movements
  where organization_id=p_organization_id and service_order_id=p_order_id
    and movement_type in ('OUT','IN') and movement_origin in ('service_order','return')
  group by inventory_item_id
  having sum(case when movement_type='OUT' then quantity else -quantity end)>0
 loop
  v_count:=v_count+1;
  select item into v_stock_item from jsonb_array_elements(p_stock_decisions) item
    where item->>'inventory_item_id'=v_part.inventory_item_id::text limit 1;
  if v_stock_item is null
    or (select count(*) from jsonb_array_elements(p_stock_decisions) item
      where item->>'inventory_item_id'=v_part.inventory_item_id::text)<>1 then
    raise exception 'Confirme o destino de cada peça retirada do estoque.' using errcode='22023'; end if;
  v_stock_state:=v_stock_item->>'decision';
  if v_stock_state is null or v_stock_state not in ('reusable','installed','damaged','not_recovered') then
    raise exception 'Destino da peça inválido.' using errcode='22023'; end if;
  if v_stock_state='reusable' then
    if v_stock_item->>'physical_confirmed' is distinct from 'true' then
     raise exception 'A devolução da peça deve ter conferência física confirmada.' using errcode='22023'; end if;
    begin
      v_return_qty:=round((v_stock_item->>'return_qty')::numeric,3);
    exception when others then
      raise exception 'Quantidade recuperada inválida.' using errcode='22023';
    end;
    if v_return_qty is null or v_return_qty<=0 or v_return_qty>v_part.qty then
      raise exception 'Quantidade recuperada maior que a saída ou inválida.' using errcode='22023'; end if;
    if not private.has_effective_organization_permission(p_organization_id,'inventory.movements.create') then
      raise exception 'Para devolver peças, o operador também precisa da permissão de movimentar estoque.' using errcode='42501'; end if;
  end if;
 end loop;
 if jsonb_array_length(coalesce(p_stock_decisions,'[]'::jsonb))<>v_count then
   raise exception 'A relação de peças foi alterada. Atualize a conferência antes de confirmar.' using errcode='22023'; end if;

 select id into v_situation_id from public.os_situations
 where organization_id=p_organization_id and
 slug=case v_outcome when 'disposal_confirmed' then 'descarte' else 'equipamento-devolvido-sem-reparo' end
 and is_active order by created_at limit 1;
 v_situation_id:=private.special_order_flow_target(p_organization_id,v_order.service_type_id,case v_outcome when 'disposal_confirmed' then 'disposal_completed' else 'unrepaired_completed' end,v_situation_id);
 if v_situation_id is null then
  raise exception 'A situação de encerramento não foi configurada para esta empresa.' using errcode='23503'; end if;

 insert into public.service_order_terminal_closures(
  organization_id,service_order_id,outcome,reason,signature_request_id,
  evidence_media_id,disposal_partner_id,confirmed_by,confirmed_at,order_snapshot
 ) values(
  p_organization_id,p_order_id,v_outcome,btrim(p_reason),v_signature.id,
  p_evidence_media_id,v_partner,auth.uid(),v_now,
  jsonb_build_object(
    'os_number',v_order.os_number,'customer_id',v_order.customer_id,
    'equipment_serial_number',v_order.serial_number,'equipment_model_id',v_order.equipment_model_id,
    'prior_situation_id',v_order.situation_id,'prior_status_id',v_order.status_id,
    'signature_pdf_hash',v_signature.final_pdf_hash
  )
 ) returning id into v_closure_id;

 for v_part in
  select inventory_item_id,
    round(sum(case when movement_type='OUT' then quantity else -quantity end),3) qty
  from public.inventory_movements
  where organization_id=p_organization_id and service_order_id=p_order_id
    and movement_type in ('OUT','IN') and movement_origin in ('service_order','return')
  group by inventory_item_id
  having sum(case when movement_type='OUT' then quantity else -quantity end)>0
 loop
  select item into v_stock_item from jsonb_array_elements(p_stock_decisions) item
    where item->>'inventory_item_id'=v_part.inventory_item_id::text limit 1;
  v_stock_state:=v_stock_item->>'decision';
  v_return_qty:=case when v_stock_state='reusable'
    then round((v_stock_item->>'return_qty')::numeric,3) else 0 end;
  v_movement_id:=null;
  if v_return_qty>0 then
    v_movement_id:=public.record_inventory_movement(
      p_organization_id,v_part.inventory_item_id,'IN',v_return_qty,null,
      (select coalesce(average_cost,purchase_price,0) from public.inventory_items
       where id=v_part.inventory_item_id and organization_id=p_organization_id),
      'Reintegração física de peça · OS #'||v_order.os_number,
      null,p_order_id,'return','Devolução conferida no encerramento '||v_outcome,'un');
    v_total_return:=v_total_return+v_return_qty;
  end if;
  insert into public.service_order_terminal_stock_lines(
   closure_id,organization_id,inventory_item_id,quantity_outstanding,
   quantity_restored,decision,movement_id,confirmed_by
  ) values(
   v_closure_id,p_organization_id,v_part.inventory_item_id,v_part.qty,
   v_return_qty,v_stock_state,v_movement_id,auth.uid());
 end loop;

 perform set_config('app.special_order_exit','true',true);
 perform set_config('app.resolve_service_order','true',true);
 perform set_config('app.complete_service_order','true',true);
 update public.service_orders set
  situation_id=v_situation_id,is_solved=(v_outcome='disposal_confirmed'),
  completed_at=v_now,completed_by=auth.uid(),closure_outcome=v_outcome,
  service_price=0,parts_total=0,subtotal=0,final_total=0,
  discount_type='amount',discount_percentage=0,discount_amount=0,
  updated_at=v_now
 where id=p_order_id and organization_id=p_organization_id;
 perform set_config('app.complete_service_order','false',true);
 perform set_config('app.resolve_service_order','false',true);
 perform set_config('app.special_order_exit','false',true);

 if v_outcome in ('returned_unrepaired','disposal_confirmed') then
  update public.financial_losses set status='confirmed',confirmed_at=v_now
  where service_order_id=p_order_id and organization_id=p_organization_id
  and source_type='rejected_service_order_quote' and status='pending_return';
 end if;

 select coalesce(jsonb_agg(jsonb_build_object(
  'inventory_item_id',stock.inventory_item_id,'name',product.name,'sku',product.sku,
  'quantity_outstanding',stock.quantity_outstanding,
  'quantity_restored',stock.quantity_restored,'decision',stock.decision,
  'movement_id',stock.movement_id
 ) order by product.name),'[]'::jsonb)
 into v_stock_snapshot
 from public.service_order_terminal_stock_lines stock
 join public.inventory_items product on product.id=stock.inventory_item_id
   and product.organization_id=stock.organization_id
 where stock.closure_id=v_closure_id;
 update public.service_order_terminal_closures
 set stock_snapshot=v_stock_snapshot where id=v_closure_id;

 return jsonb_build_object(
 'id',v_closure_id,'order_id',p_order_id,'outcome',v_outcome,
 'completed_at',v_now,'signature_request_id',v_signature.id,
 'situation_id',v_situation_id,
 'returned_to_stock',v_total_return);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_order_completion_evidence_config_v1(p_organization_id uuid, p_service_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_type uuid;
  v_payment_enabled boolean;
  v_delivery_enabled boolean;
  v_payment_required boolean;
  v_delivery_required boolean;
  v_payment_type_id uuid;
  v_delivery_type_id uuid;
  v_payment_attached boolean;
  v_delivery_attached boolean;
  v_logistics boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR NOT private.can_access_shared_organization_resource(p_organization_id,'orders','read')
    OR NOT private.has_effective_organization_permission(p_organization_id,'orders.complete')
  THEN
    RAISE EXCEPTION 'Sem permissão para consultar a conclusão desta empresa.'
      USING errcode='42501';
  END IF;

  SELECT o.service_type_id INTO v_type
  FROM public.service_orders o
  WHERE o.id=p_service_order_id AND o.organization_id=p_organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS não encontrada na empresa selecionada.' USING errcode='22023';
  END IF;

  SELECT COALESCE(st.enable_payment_proof_on_completion,true),
         COALESCE(st.enable_delivery_evidence_on_completion,false)
  INTO v_payment_enabled,v_delivery_enabled
  FROM public.service_types st
  WHERE st.id=v_type AND st.organization_id=p_organization_id;
  v_payment_enabled := COALESCE(v_payment_enabled,true);
  v_delivery_enabled := COALESCE(v_delivery_enabled,false);

  SELECT COALESCE(s.require_payment_proof_on_completion,false),
         COALESCE(s.require_delivery_evidence_on_completion,false)
  INTO v_payment_required,v_delivery_required
  FROM public.organization_company_settings s
  WHERE s.organization_id=p_organization_id;

  IF v_payment_enabled THEN
    SELECT typ.id INTO v_payment_type_id
    FROM public.attachment_types typ
    WHERE typ.organization_id=p_organization_id AND typ.is_active
      AND lower(btrim(typ.name))='comprovante de pagamento'
    ORDER BY typ.created_at,typ.id LIMIT 1;
  END IF;

  SELECT coalesce((select j.status<>'cancelled' from public.logistics_jobs j where j.organization_id=p_organization_id and j.order_id=p_service_order_id and j.kind='delivery' order by j.created_at desc,j.id desc limit 1),false) INTO v_logistics;
  IF v_logistics THEN v_delivery_enabled:=true; v_delivery_required:=true; END IF;
  IF v_delivery_enabled THEN
    SELECT typ.id INTO v_delivery_type_id
    FROM public.attachment_types typ
    WHERE typ.organization_id=p_organization_id AND typ.is_active
      AND lower(btrim(typ.name)) IN ('evidência de entrega','evidencia de entrega')
    ORDER BY CASE WHEN lower(btrim(typ.name))='evidência de entrega' THEN 0 ELSE 1 END,
             typ.created_at,typ.id LIMIT 1;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.service_order_situation_media link
    JOIN public.attachment_types typ
      ON typ.id=link.attachment_type_id AND typ.organization_id=p_organization_id
    WHERE link.organization_id=p_organization_id
      AND link.service_order_id=p_service_order_id
      AND link.situation_id IS NULL
      AND lower(btrim(typ.name))='comprovante de pagamento'
  ) INTO v_payment_attached;

  SELECT EXISTS (
    SELECT 1
    FROM public.service_order_situation_media link
    JOIN public.attachment_types typ
      ON typ.id=link.attachment_type_id AND typ.organization_id=p_organization_id
    WHERE link.organization_id=p_organization_id
      AND link.service_order_id=p_service_order_id
      AND link.situation_id IS NULL
      AND lower(btrim(typ.name)) IN ('evidência de entrega','evidencia de entrega')
  ) INTO v_delivery_attached;

  RETURN jsonb_build_object(
    'delivery_from_logistics',v_logistics,
    'logistics_block_reason',private.order_logistics_completion_error(p_organization_id,p_service_order_id),
    'payment_enabled',v_payment_enabled,
    'payment_required',v_payment_enabled AND COALESCE(v_payment_required,false),
    'payment_attachment_type_id',v_payment_type_id,
    'payment_attached',v_payment_attached,
    'delivery_enabled',v_delivery_enabled,
    'delivery_required',v_delivery_enabled AND COALESCE(v_delivery_required,false),
    'delivery_attachment_type_id',v_delivery_type_id,
    'delivery_attached',v_delivery_attached
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_service_order_workspace_v1(p_organization_id uuid, p_service_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_order jsonb;
begin
  if (select auth.uid()) is null
     or p_organization_id is null
     or p_service_order_id is null
     or not exists (
       select 1
       from public.service_orders service_order
       where service_order.id = p_service_order_id
         and service_order.organization_id = p_organization_id
         and private.can_view_service_order(service_order.id)
     ) then
    raise exception 'OS não encontrada ou sem acesso.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', so.id,
    'internal_notes_saved_at',coalesce(so.internal_notes_saved_at,(select a.created_at from public.organization_audit_logs a where a.organization_id=so.organization_id and a.table_name='service_orders' and a.entity_id=so.id::text and a.actor_user_id is not null and (a.changed_fields->'internal_notes'->>'after'=so.internal_notes or (a.operation='insert' and a.row_snapshot->>'internal_notes'=so.internal_notes)) order by a.created_at desc,a.id desc limit 1)),
    'internal_notes_saved_by_name',coalesce(so.internal_notes_saved_by_name,(select a.actor_name_snapshot from public.organization_audit_logs a where a.organization_id=so.organization_id and a.table_name='service_orders' and a.entity_id=so.id::text and a.actor_user_id is not null and (a.changed_fields->'internal_notes'->>'after'=so.internal_notes or (a.operation='insert' and a.row_snapshot->>'internal_notes'=so.internal_notes)) order by a.created_at desc,a.id desc limit 1)),
    'logistics_block_reason',private.order_logistics_completion_error(so.organization_id,so.id),
    'logistics_counter_confirmed',exists(select 1 from private.order_logistics_counter_receipts c where c.organization_id=so.organization_id and c.service_order_id=so.id),
    'organization_id', so.organization_id,
    'status_id', so.status_id,
    'order_status', (select jsonb_build_object('id',st.id,'name',st.name,'slug',st.slug,'color',st.color) from public.order_statuses st where st.id=so.status_id and st.organization_id=so.organization_id),
    'situation_id', so.situation_id,
    'terminal_pending_kind', private.active_order_exit_kind(so.organization_id,so.id),
    'order_intake_mode', so.order_intake_mode,
    'order_intake_received_at', so.order_intake_received_at,
    'equipment_received_at', so.equipment_received_at,
    'situation', (select to_jsonb(si) from public.os_situations si where si.id=so.situation_id and si.organization_id=so.organization_id),
    'cancelled_at', so.cancelled_at,
    'cancelled_by', so.cancelled_by,
    'cancellation_reason', so.cancellation_reason,
    'return_classification', so.return_classification,
    'return_root_id', so.return_root_id,
    'updated_at', so.updated_at,
    'is_solved', so.is_solved,
    'service_type', (
      select jsonb_build_object(
        'id', st.id, 'title', st.title, 'is_disposal', st.is_disposal,
        'quote_workflow_enabled', st.quote_workflow_enabled,
        'generates_warranty', st.generates_warranty
      )
      from public.service_types st
      where st.id=so.service_type_id and st.organization_id=so.organization_id
    ),
    'disposal_partner', (
      select jsonb_build_object('id', e.id, 'name', e.name)
      from public.entities e
      where e.id=so.disposal_partner_id and e.organization_id=so.organization_id
    ),
    'solved_at', so.solved_at,
    'completed_at', so.completed_at,
    'closure_outcome', so.closure_outcome,
    'completed_by', so.completed_by,
    'situation_started_at', so.situation_started_at,
    'service_price', so.service_price,
    'parts_total', so.parts_total,
    'subtotal', so.subtotal,
    'discount_type', so.discount_type,
    'discount_percentage', so.discount_percentage,
    'discount_amount', so.discount_amount,
    'final_total', so.final_total,
    'commercial_pricing_enabled', so.commercial_pricing_enabled,
    'cannot_be_solved', so.cannot_be_solved,
    'cannot_be_solved_reason', so.cannot_be_solved_reason,
    'diagnosis', so.diagnosis,
    'solution', so.solution,
    'loose_parts', so.loose_parts,
    'assigned_profile', case
      when assigned_profile.id is null then null
      else jsonb_build_object(
        'id', assigned_profile.id,
        'full_name', assigned_profile.full_name
      )
    end,
    'technician_links', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'employee_id', link.employee_id,
          'employee', case
            when employee.id is null then null
            else jsonb_build_object(
              'id', employee.id,
              'full_name', employee.full_name,
              'function_name', employee.function_name,
              'is_active', employee.is_active
            )
          end
        )
        order by employee.full_name nulls last, link.employee_id
      )
      from public.service_order_technicians link
      left join public.employees employee on employee.id = link.employee_id
      where link.service_order_id = so.id
    ), '[]'::jsonb),
    'seller_links', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'employee_id', link.employee_id,
          'employee', case
            when employee.id is null then null
            else jsonb_build_object(
              'id', employee.id,
              'full_name', employee.full_name,
              'function_name', employee.function_name,
              'is_active', employee.is_active
            )
          end
        )
        order by employee.full_name nulls last, link.employee_id
      )
      from public.service_order_sellers link
      left join public.employees employee on employee.id = link.employee_id
      where link.service_order_id = so.id
    ), '[]'::jsonb),
    'solution_attempt_count', (
      select count(*)
      from public.service_order_solution_attempts attempt
      where attempt.organization_id = so.organization_id
        and attempt.service_order_id = so.id
    ),
    'active_solution_attempt', (
      select jsonb_build_object(
        'id', attempt.id,
        'organization_id', attempt.organization_id,
        'service_order_id', attempt.service_order_id,
        'attempt_number', attempt.attempt_number,
        'diagnosis', attempt.diagnosis,
        'solution', attempt.solution,
        'loose_parts', attempt.loose_parts,
        'solved_at', attempt.solved_at,
        'solved_by', attempt.solved_by,
        'reverted_at', attempt.reverted_at,
        'reverted_by', attempt.reverted_by,
        'revert_reason', attempt.revert_reason,
        'created_at', attempt.created_at,
        'solved_by_profile', case
          when solved_by_profile.id is null then null
          else jsonb_build_object(
            'id', solved_by_profile.id,
            'full_name', solved_by_profile.full_name
          )
        end,
        'reverted_by_profile', case
          when reverted_by_profile.id is null then null
          else jsonb_build_object(
            'id', reverted_by_profile.id,
            'full_name', reverted_by_profile.full_name
          )
        end
      )
      from public.service_order_solution_attempts attempt
      left join public.profiles solved_by_profile on solved_by_profile.id = attempt.solved_by
      left join public.profiles reverted_by_profile on reverted_by_profile.id = attempt.reverted_by
      where attempt.organization_id = so.organization_id
        and attempt.service_order_id = so.id
        and attempt.reverted_at is null
      order by attempt.attempt_number desc
      limit 1
    )
  )
  into v_order
  from public.service_orders so
  left join public.profiles assigned_profile on assigned_profile.id = so.assigned_to
  where so.organization_id = p_organization_id
    and so.id = p_service_order_id
  limit 1;

  if v_order is null then
    return null;
  end if;

  return jsonb_build_object(
    'current_order', v_order,
    'history', coalesce((
      select jsonb_agg(
        to_jsonb(history)
        || jsonb_build_object(
          'notes', history.note,
          'order_status', case
            when status.id is null then null
            else jsonb_build_object('name', status.name)
          end
        )
        order by history.created_at desc
      )
      from public.service_order_status_history history
      left join public.order_statuses status on status.id = history.to_status_id
      where history.organization_id = p_organization_id
        and history.service_order_id = p_service_order_id
    ), '[]'::jsonb),
    'history_notes', coalesce((
      select jsonb_agg(to_jsonb(note) order by note.created_at desc)
      from public.service_order_history_notes note
      where note.service_order_id = p_service_order_id
    ), '[]'::jsonb),
    'media', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', link.id,
          'media_id', link.media_id,
          'sort_order', link.sort_order,
          'media', case
            when media.id is null then null
            else jsonb_build_object(
              'id', media.id,
              'file_name', media.file_name,
              'bucket_id', media.bucket_id,
              'storage_path', media.storage_path,
              'uploaded_by_name',(select p.full_name from public.profiles p where p.id=media.uploaded_by),
              'created_at',media.created_at
            )
          end
        )
        order by link.sort_order, link.created_at
      )
      from public.service_order_media link
      left join public.media media on media.id = link.media_id
      where link.organization_id = p_organization_id
        and (link.service_order_id = p_service_order_id
          or (coalesce(link.sort_order,0)<1000 and exists(
            select 1 from public.service_orders child
            join public.service_orders root on root.id=child.return_root_id and root.organization_id=child.organization_id
            where child.id=p_service_order_id and child.organization_id=p_organization_id
              and root.id=link.service_order_id and child.customer_id=root.customer_id
              and private.can_view_service_order(root.id)
              and not exists(select 1 from public.service_order_media own
                where own.organization_id=p_organization_id and own.service_order_id=child.id
                  and coalesce(own.sort_order,0)<1000
                  and (coalesce(own.sort_order,0)>=500)=(coalesce(link.sort_order,0)>=500))
          )))
    ), '[]'::jsonb),
    'used_items', coalesce((
      select jsonb_agg(
        to_jsonb(used_item)
        || jsonb_build_object(
          'inventory_item', case
            when inventory_item.id is null then null
            else jsonb_build_object(
              'id', inventory_item.id,
              'name', inventory_item.name,
              'sku', inventory_item.sku,
              'unit', inventory_item.unit
            )
          end
        )
        order by used_item.created_at desc
      )
      from public.service_order_used_items used_item
      left join public.inventory_items inventory_item on inventory_item.id = used_item.inventory_item_id
      where used_item.organization_id = p_organization_id
        and used_item.service_order_id = p_service_order_id
    ), '[]'::jsonb),
    'technical_values', coalesce((
      select jsonb_agg(to_jsonb(value) order by value.created_at)
      from public.service_order_technical_values value
      where value.organization_id = p_organization_id
        and value.service_order_id = p_service_order_id
    ), '[]'::jsonb),
    'part_requests', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', request.id,
          'service_order_id', request.service_order_id,
          'requested_by', request.requested_by,
          'purpose', request.purpose,
          'status', request.status,
          'notes', request.notes,
          'reviewed_by', request.reviewed_by,
          'reviewed_at', request.reviewed_at,
          'review_notes', request.review_notes,
          'created_at', request.created_at,
          'service_order', jsonb_build_object(
            'is_solved', service_order.is_solved,
            'completed_at', service_order.completed_at
          ),
          'requested_by_profile', case
            when requester.id is null then null
            else jsonb_build_object('full_name', requester.full_name)
          end,
          'reviewed_by_profile', case
            when reviewer.id is null then null
            else jsonb_build_object('full_name', reviewer.full_name)
          end,
          'items', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', item.id,
                'inventory_item_id', item.inventory_item_id,
                'quantity', item.quantity,
                'approved_quantity', item.approved_quantity,
                'source_test_item_id', item.source_test_item_id,
                'delivered_quantity', item.delivered_quantity,
                'delivered_at', item.delivered_at,
                'delivered_by', item.delivered_by,
                'technician_received_quantity', item.technician_received_quantity,
                'technician_received_at', item.technician_received_at,
                'technician_received_by', item.technician_received_by,
                'return_pending_quantity', item.return_pending_quantity,
                'return_registered_at', item.return_registered_at,
                'return_registered_by', item.return_registered_by,
                'returned_quantity', item.returned_quantity,
                'return_received_at', item.return_received_at,
                'return_received_by', item.return_received_by,
                'damaged_quantity', item.damaged_quantity,
                'resolution_reverted_quantity', item.resolution_reverted_quantity,
                'inventory_item', case
                  when inventory_item.id is null then null
                  else jsonb_build_object(
                    'id', inventory_item.id,
                    'name', inventory_item.name,
                    'sku', inventory_item.sku,
                    'unit', inventory_item.unit,
                    'conversion_factor', inventory_item.conversion_factor,
                    'quantity', inventory_item.quantity
                  )
                end
              )
              order by item.created_at, item.id
            )
            from public.service_order_part_request_items item
            left join public.inventory_items inventory_item on inventory_item.id = item.inventory_item_id
            where item.organization_id = p_organization_id
              and item.request_id = request.id
          ), '[]'::jsonb)
        )
        order by request.created_at desc
      )
      from public.service_order_part_requests request
      join public.service_orders service_order on service_order.id = request.service_order_id
      left join public.profiles requester on requester.id = request.requested_by
      left join public.profiles reviewer on reviewer.id = request.reviewed_by
      where request.organization_id = p_organization_id
        and request.service_order_id = p_service_order_id
    ), '[]'::jsonb),
    'situation_documents', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', link.id,
          'service_order_id', link.service_order_id,
          'situation_id', link.situation_id,
          'media_id', link.media_id,
          'attachment_type_id', link.attachment_type_id,
          'created_at', link.created_at,
          'uploaded_by',link.uploaded_by,
          'uploaded_by_profile', (select jsonb_build_object('full_name',p.full_name) from public.profiles p where p.id=link.uploaded_by),
          'media', case
            when media.id is null then null
            else jsonb_build_object(
              'id', media.id,
              'file_name', media.file_name,
              'mime_type', media.mime_type,
              'bucket_id',media.bucket_id
            )
          end,
          'attachment_type', case
            when attachment_type.id is null then null
            else jsonb_build_object(
              'id', attachment_type.id,
              'name', attachment_type.name,
              'is_active', attachment_type.is_active
            )
          end
        )
        order by link.created_at
      )
      from public.service_order_situation_media link
      left join public.media media on media.id = link.media_id
      left join public.attachment_types attachment_type on attachment_type.id = link.attachment_type_id
      where link.organization_id = p_organization_id
        and link.service_order_id = p_service_order_id
    ), '[]'::jsonb),
    'situation_visits', coalesce((
      select jsonb_agg(to_jsonb(visit) order by visit.entered_at desc)
      from public.service_order_situation_visits visit
      where visit.organization_id = p_organization_id
        and visit.service_order_id = p_service_order_id
    ), '[]'::jsonb)
  );
end;
$function$;

create trigger universal_audit_row_changes after insert or update or delete on public.logistics_jobs for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.logistics_displacements for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.logistics_incidents for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.service_order_quote_proposals for each row execute function private.audit_log_row_change();
create or replace function private.guard_logistics_displacement_order()
returns trigger language plpgsql security definer set search_path='' as $$
declare j public.logistics_jobs; o public.service_orders;
begin
 select * into j from public.logistics_jobs where id=new.job_id and organization_id=new.organization_id and shift_id=new.shift_id;
 if j.order_id is null then return new; end if;
 select * into o from public.service_orders where organization_id=j.organization_id and id=j.order_id for update;
 if not found or o.completed_at is not null or o.cancelled_at is not null then raise exception 'OS encerrada ou indisponível.' using errcode='23514';end if;
 if j.kind='delivery' and not o.is_solved and coalesce(private.active_order_exit_kind(o.organization_id,o.id),'')<>'unrepaired'
 and not exists(select 1 from public.service_order_quote_proposals q where q.organization_id=o.organization_id and q.service_order_id=o.id and q.status='rejected' and q.applied_at is null) then
 raise exception 'Solucione a OS antes de iniciar a entrega.' using errcode='23514';end if;
 return new;
end $$;
revoke all on function private.guard_logistics_displacement_order() from public,anon,authenticated;
create trigger aa_logistics_displacement_order before insert on public.logistics_displacements for each row execute function private.guard_logistics_displacement_order();
-- Record operational changes across modules without copying message content,
-- printer pages, fiscal payloads, credentials or other unnecessary private data.
create or replace function private.audit_operational_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare raw_new jsonb:=to_jsonb(new); raw_old jsonb:='{}'; keys text[]; before_row jsonb; after_row jsonb; delta jsonb; actor uuid; actor_name text; org uuid; module text; ctx text;
begin
 if tg_op='UPDATE' then raw_old:=to_jsonb(old);end if;
 case tg_table_name
 when 'union_print_dispatch' then keys:=array['id','organization_id','server_id','user_id','printer','status','claimed_at','completed_at'];module:='print_center';
 when 'union_print_jobs' then keys:=array['id','organization_id','user_id','printer_name','quantity','dispatch_id'];module:='print_center';
 when 'fiscal_documents' then keys:=array['id','organization_id','source_order_id','document_type','status','external_id','created_by','requires_fiscal_review'];module:='fiscal';
 when 'union_whatsapp_protocols' then keys:=array['id','organization_id','conversation_id','protocol_number','status','assigned_to','department_id','opened_by','closed_by','closed_at','assigned_at'];module:='whatsapp';
 when 'union_whatsapp_handoffs' then keys:=array['id','organization_id','conversation_id','protocol_id','actor_id','action','to_user_id','to_department_id'];module:='whatsapp';
 else return new;end case;
 select coalesce(jsonb_object_agg(k,raw_new->k),'{}') into after_row from unnest(keys) k;
 select coalesce(jsonb_object_agg(k,raw_old->k),'{}') into before_row from unnest(keys) k;
 if tg_op='UPDATE' and before_row=after_row then return new;end if;
 select coalesce(jsonb_object_agg(k,jsonb_build_object('before',before_row->k,'after',after_row->k)),'{}') into delta from unnest(keys) k where before_row->k is distinct from after_row->k;
 actor:=auth.uid();org:=(raw_new->>'organization_id')::uuid;
 if actor is null and tg_table_name='union_whatsapp_handoffs' then actor:=(raw_new->>'actor_id')::uuid;end if;
 if actor is null and tg_op='INSERT' then actor:=coalesce(private.audit_try_uuid(raw_new->>'created_by'),private.audit_try_uuid(raw_new->>'opened_by'),private.audit_try_uuid(raw_new->>'user_id'));end if;
 if actor is not null then select full_name into actor_name from public.profiles where id=actor;if not found then actor:=null;end if;end if;
 ctx:=raw_new->>'source_order_id';
 if ctx is null and module='whatsapp' then select c.service_order_id::text into ctx from public.union_whatsapp_conversations c where c.organization_id=org and c.id::text=raw_new->>'conversation_id';end if;
 insert into public.organization_audit_logs(organization_id,actor_user_id,actor_name_snapshot,action,operation,entity_type,entity_id,table_name,module_key,context_type,context_id,source,changed_fields,row_snapshot,metadata)
 values(org,actor,actor_name,tg_table_name||'.'||lower(tg_op),lower(tg_op),tg_table_name,raw_new->>'id',tg_table_name,module,case when ctx is not null then 'service_order' else module end,coalesce(ctx,raw_new->>'id'),
 case when auth.uid() is not null then 'authenticated_user' when actor is not null then 'server_on_behalf' else 'system' end,case when tg_op='UPDATE' then delta else '{}'::jsonb end,case when tg_op='INSERT' then after_row else null end,'{}');
 return new;
end $$;
revoke all on function private.audit_operational_event() from public,anon,authenticated;
create trigger audit_operational_event after insert or update on private.union_print_dispatch for each row execute function private.audit_operational_event();
create trigger audit_operational_event after insert or update on public.union_print_jobs for each row execute function private.audit_operational_event();
create trigger audit_operational_event after insert or update on public.fiscal_documents for each row execute function private.audit_operational_event();
create trigger audit_operational_event after insert or update on public.union_whatsapp_protocols for each row execute function private.audit_operational_event();
create trigger audit_operational_event after insert on public.union_whatsapp_handoffs for each row execute function private.audit_operational_event();

notify pgrst,'reload schema';

