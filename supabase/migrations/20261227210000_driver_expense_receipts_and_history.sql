-- Aplicativo do motorista: comprovante de despesa e consulta das jornadas já encerradas.
-- Somente aditiva. O motorista continua sem editar nem excluir despesas e arquivos, e só
-- enxerga o que é da própria jornada (e, nos arquivos, o que ele mesmo enviou).
-- Rollback: restaurar private.logistics_evidence_access sem a última alternativa de leitura;
-- remover primeiro as políticas driver_receipts_* e depois as funções novas. A coluna e o
-- bucket guardam documentos: remover apenas com autorização expressa.

alter table public.logistics_expenses add column if not exists receipt_path text;
-- Um arquivo comprova uma única despesa.
create unique index if not exists logistics_expenses_receipt_path
 on public.logistics_expenses (organization_id, receipt_path) where receipt_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logistics-expense-receipts', 'logistics-expense-receipts', false, 8388608, '{image/jpeg,image/png,image/webp}'::text[])
on conflict (id) do update set public = false,
 file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Vínculo do usuário com o motorista da jornada, aberta ou encerrada.
create or replace function private.driver_owns_shift(p_org uuid, p_shift uuid, p_closed boolean)
 returns boolean language sql stable security definer set search_path to ''
as $function$
 select (select auth.uid()) is not null
  and private.can_access_field_tracking(p_org, 'field_tracking.share')
  and exists(select 1 from public.logistics_shifts s
   join public.logistics_drivers d on d.organization_id = s.organization_id and d.id = s.driver_id
   join public.employees e on e.organization_id = d.organization_id and e.id = d.employee_id
   where s.organization_id = p_org and s.id = p_shift and (s.ended_at is not null) = p_closed
    and d.is_active and e.is_active and e.profile_id = (select auth.uid()));
$function$;

-- Caminho do comprovante: empresa/jornada/usuário/expense-<uuid>.<ext>
create or replace function private.expense_receipt_access(p_name text, p_write boolean)
 returns boolean language sql stable security definer set search_path to ''
as $function$
 select case
  when (select auth.uid()) is null
    or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}/expense-[0-9a-f-]{36}[.](jpg|png|webp)$'
   then false
  when p_write then
   split_part(p_name, '/', 3) = (select auth.uid())::text
   and private.driver_owns_shift(split_part(p_name, '/', 1)::uuid, split_part(p_name, '/', 2)::uuid, false)
  else
   (split_part(p_name, '/', 3) = (select auth.uid())::text
     and (private.driver_owns_shift(split_part(p_name, '/', 1)::uuid, split_part(p_name, '/', 2)::uuid, false)
       or private.driver_owns_shift(split_part(p_name, '/', 1)::uuid, split_part(p_name, '/', 2)::uuid, true)))
   or (private.can_access_field_tracking(split_part(p_name, '/', 1)::uuid, 'field_tracking.view')
     and private.can_access_field_tracking(split_part(p_name, '/', 1)::uuid, 'field_tracking.manage'))
 end;
$function$;

create policy driver_receipts_read on storage.objects for select to authenticated
 using (bucket_id = 'logistics-expense-receipts' and private.expense_receipt_access(name, false));
create policy driver_receipts_insert on storage.objects for insert to authenticated
 with check (bucket_id = 'logistics-expense-receipts' and private.expense_receipt_access(name, true));
create policy driver_receipts_read_guard on storage.objects as restrictive for select to authenticated
 using (bucket_id <> 'logistics-expense-receipts' or private.expense_receipt_access(name, false));
create policy driver_receipts_insert_guard on storage.objects as restrictive for insert to authenticated
 with check (bucket_id <> 'logistics-expense-receipts' or private.expense_receipt_access(name, true));
create policy driver_receipts_no_overwrite on storage.objects as restrictive for update to authenticated
 using (bucket_id <> 'logistics-expense-receipts') with check (bucket_id <> 'logistics-expense-receipts');
create policy driver_receipts_no_delete on storage.objects as restrictive for delete to authenticated
 using (bucket_id <> 'logistics-expense-receipts');
create policy driver_receipts_no_anon on storage.objects as restrictive for all to anon
 using (bucket_id <> 'logistics-expense-receipts') with check (bucket_id <> 'logistics-expense-receipts');

-- Mesma despesa da v1 (idempotente por p_op), agora com o arquivo já enviado.
create or replace function public.driver_add_expense_v2(
 p_org uuid, p_shift uuid, p_op uuid, p_category text, p_amount numeric, p_description text,
 p_liters numeric, p_receipt text)
 returns uuid language plpgsql security definer set search_path to ''
as $function$
declare uid uuid := (select auth.uid()); eid uuid;
begin
 if uid is null or p_receipt is null
   or p_receipt !~ ('^' || p_org::text || '/' || p_shift::text || '/' || uid::text || '/expense-[0-9a-f-]{36}[.](jpg|png|webp)$') then
  raise exception 'Comprovante inválido.' using errcode = '42501';
 end if;
 if not exists(select 1 from storage.objects where bucket_id = 'logistics-expense-receipts' and name = p_receipt) then
  raise exception 'Comprovante não enviado.' using errcode = '23514';
 end if;
 -- Reenvio depois da resposta perdida: a despesa já foi gravada, mesmo que a jornada
 -- tenha sido encerrada nesse intervalo.
 select id into eid from public.logistics_expenses
  where organization_id = p_org and client_op_id = p_op and shift_id = p_shift
   and created_by = uid and receipt_path = p_receipt;
 if eid is not null then return eid; end if;
 -- A v1 confere a jornada aberta do próprio motorista, os valores e o reenvio.
 eid := public.driver_add_expense_v1(p_org, p_shift, p_op, p_category, p_amount, p_description, p_liters);
 update public.logistics_expenses set receipt_path = p_receipt
  where organization_id = p_org and id = eid and shift_id = p_shift and created_by = uid
   and receipt_path is null and financial_entry_id is null;
 -- Nunca responder sucesso com o comprovante ignorado.
 if not found then
  raise exception 'Esta despesa já foi registrada com outros dados.' using errcode = '23514';
 end if;
 return eid;
end $function$;

-- Arquivo que o próprio motorista enviou numa jornada dele já encerrada.
create or replace function private.driver_owns_closed_evidence(p_name text)
 returns boolean language sql stable security definer set search_path to ''
as $function$
 select (select auth.uid()) is not null
  and split_part(p_name, '/', 3) = (select auth.uid())::text
  and exists(select 1 from public.logistics_jobs j
   where j.organization_id::text = split_part(p_name, '/', 1) and j.id::text = split_part(p_name, '/', 2)
    and private.driver_owns_shift(j.organization_id, j.shift_id, true));
$function$;

-- Parte da definição vigente; só acrescenta a leitura do próprio arquivo de jornada encerrada.
create or replace function private.logistics_evidence_access(p_name text, p_write boolean)
 returns boolean language sql stable set search_path to ''
as $function$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(photo-[0-9a-f-]{36}[.](jpg|png|webp|mp4|mov|webm)|(label|payment)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and ((not p_write and (private.can_read_linked_logistics_evidence(p_name) or private.driver_owns_closed_evidence(p_name)))
  or exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (
  split_part(p_name,'/',3)=(select auth.uid())::text
  and (
   -- Motorista da jornada, da atribuição até a confirmação.
   (private.owns_logistics_shift(j.organization_id,j.shift_id) and j.status in ('assigned','loaded','arrived')
     and (split_part(p_name,'/',4) not like 'payment-%' or j.kind='delivery'))
   -- Gestão: foto do recebimento da coleta na assistência e foto da etiqueta.
   or (private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')
     and ((split_part(p_name,'/',4) like 'photo-%' and j.kind='pickup' and j.status='collected')
       or (split_part(p_name,'/',4) like 'label-%' and j.status in ('requested','assigned','loaded'))))
  )
 ))))
$function$;

-- Complementa logistics_closed_detail para o aplicativo: equipamento, arquivos e comprovantes.
create or replace function public.driver_history_extras_v1(p_org uuid, p_shift uuid)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare uid uuid := (select auth.uid()); jobs jsonb; media jsonb; receipts jsonb;
begin
 if uid is null or not private.driver_owns_shift(p_org, p_shift, true) then
  raise exception 'Jornada encerrada indisponível.' using errcode = '42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'equipment', jsonb_build_object(
    'type', coalesce(nullif(ce.equipment_type_name, ''), et.name, split_part(j.pickup_equipment, ' · ', 1)),
    'brand', coalesce(nullif(ce.equipment_brand_name, ''), eb.name, nullif(split_part(j.pickup_equipment, ' · ', 2), '')),
    'model', coalesce(nullif(ce.equipment_model_name, ''), em.name, o.model)))), '[]'::jsonb) into jobs
  from public.logistics_jobs j
  left join public.service_orders o on o.organization_id = j.organization_id and o.id = j.order_id
  left join public.customer_equipments ce on ce.id = o.customer_equipment_id and ce.organization_id = j.organization_id
  left join public.equipment_types et on et.id = coalesce(o.equipment_type_id, j.pickup_equipment_type_id) and et.organization_id = j.organization_id
  left join public.equipment_brands eb on eb.id = o.equipment_brand_id and eb.organization_id = j.organization_id
  left join public.equipment_models em on em.id = o.equipment_model_id and em.organization_id = j.organization_id
  where j.organization_id = p_org and j.shift_id = p_shift;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.path), '[]'::jsonb) into media from (
  select j.id as job_id, o.bucket_id as bucket, o.name as path, coalesce(o.metadata->>'mimetype', '') as mime_type, o.created_at,
   case
    when split_part(o.name, '/', 4) like 'payment-%' then 'payment_proof'
    when split_part(o.name, '/', 4) like 'label-%' then 'label'
    when j.kind = 'pickup' then 'pickup_evidence'
    else 'delivery_evidence' end as kind
  from public.logistics_jobs j
  join storage.objects o on o.bucket_id = 'logistics-evidence'
   and o.name like p_org::text || '/' || j.id::text || '/' || uid::text || '/%'
  where j.organization_id = p_org and j.shift_id = p_shift
   and split_part(o.name, '/', 4) ~ '^(photo|payment|label)-'
  order by o.created_at limit 500) x;
 select coalesce(jsonb_agg(jsonb_build_object('expense_id', e.id, 'path', e.receipt_path)), '[]'::jsonb) into receipts
  from public.logistics_expenses e
  where e.organization_id = p_org and e.shift_id = p_shift and e.receipt_path is not null
   and split_part(e.receipt_path, '/', 3) = uid::text;
 return jsonb_build_object('jobs', jobs, 'media', media, 'receipts', receipts);
end $function$;

revoke all on function private.driver_owns_shift(uuid, uuid, boolean) from public, anon;
revoke all on function private.expense_receipt_access(text, boolean) from public, anon;
revoke all on function private.driver_owns_closed_evidence(text) from public, anon;
grant execute on function private.driver_owns_shift(uuid, uuid, boolean) to authenticated;
grant execute on function private.expense_receipt_access(text, boolean) to authenticated;
grant execute on function private.driver_owns_closed_evidence(text) to authenticated;
revoke all on function public.driver_add_expense_v2(uuid, uuid, uuid, text, numeric, text, numeric, text) from public, anon;
revoke all on function public.driver_history_extras_v1(uuid, uuid) from public, anon;
grant execute on function public.driver_add_expense_v2(uuid, uuid, uuid, text, numeric, text, numeric, text) to authenticated;
grant execute on function public.driver_history_extras_v1(uuid, uuid) to authenticated;
