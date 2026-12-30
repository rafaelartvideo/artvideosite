-- Conferência financeira não equivale a pagamento recebido.
create or replace function private.driver_record_delivery_payment_v2(
  p_org uuid, p_job uuid, p_op uuid, p_amount numeric, p_method uuid, p_installments integer, p_condition text,
  p_seen_amount numeric, p_seen_cash numeric, p_seen_max integer, p_at timestamptz, p_reason text, p_detail text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare j public.logistics_jobs%rowtype; m public.financial_payment_methods%rowtype; uid uuid := (select auth.uid());
  late boolean; received numeric := round(p_amount, 2); previous jsonb; result jsonb;
begin
  if p_reason is null or p_reason not in ('remote','office','no_proof','third_party','renegotiated','divergence','equipment_failure','other') or (p_reason = 'other' and length(btrim(coalesce(p_detail,''))) < 3) or length(coalesce(p_detail,'')) > 500 then
    raise exception 'Informe uma justificativa válida para a conferência.' using errcode = '22023';
  end if;
  if p_op is null or p_condition is null or p_condition not in ('normal', 'cash')
     or received is null or received = 'NaN'::numeric
     or p_seen_amount is null or p_seen_amount = 'NaN'::numeric or p_seen_amount <= 0
     or (p_seen_cash is not null and (p_seen_cash = 'NaN'::numeric or p_seen_cash <= 0 or p_seen_cash > p_seen_amount))
     or p_seen_max is null or p_seen_max not between 1 and 12 then
    raise exception 'Condições de pagamento inválidas.' using errcode = '22023';
  end if;
  select * into j from public.logistics_jobs where organization_id = p_org and id = p_job for update;
  if uid is null or not found then
    raise exception 'Entrega indisponível para este motorista.' using errcode = '42501';
  end if;
  late := not (private.owns_logistics_shift(p_org, j.shift_id) and j.status in ('assigned', 'loaded', 'arrived'));
  if late and not private.driver_was_on_delivery(p_org, p_job) then
    raise exception 'Entrega indisponível para este motorista.' using errcode = '42501';
  end if;
  previous := j.payment_received;
  if previous->>'op' = p_op::text
     or exists(select 1 from jsonb_array_elements(coalesce(previous->'history', '[]'::jsonb)) h where h->>'op' = p_op::text) then
    return previous;
  end if;
  if j.kind <> 'delivery' or not j.collect_payment or j.payment_authorized is null then
    raise exception 'Esta entrega não tem pagamento a receber.' using errcode = '23514';
  end if;
  if received <= 0 or received > (j.payment_authorized->>'amount')::numeric
     or received > round(p_seen_amount, 2) then
    raise exception 'O valor informado precisa ser maior que zero e não passar do autorizado.' using errcode = '23514';
  end if;
  if p_condition = 'cash' and coalesce(p_installments, 0) <> 1 then
    raise exception 'Valor à vista não pode ser parcelado.' using errcode = '23514';
  end if;
  select * into m from public.financial_payment_methods where organization_id = p_org and id = p_method and method_type <> 'boleto';
  if not found then raise exception 'Forma de pagamento inválida.' using errcode = '23503'; end if;
  if coalesce(p_installments, 0) < 1 or p_installments > p_seen_max
     or p_installments > (j.payment_authorized->>'installments')::integer
     or (p_installments > 1 and m.method_type <> 'credit_card') then
    raise exception 'Quantidade de parcelas não autorizada.' using errcode = '23514';
  end if;
  if previous is not null then
    raise exception 'Já existe uma informação de pagamento; solicite a revisão na assistência.' using errcode = '23514';
  end if;
  result := jsonb_build_object('op', p_op, 'amount', received, 'condition', p_condition,
    'method_id', m.id, 'method_name', m.name, 'method_type', m.method_type, 'installments', p_installments,
    'terms', jsonb_build_object('amount', round(p_seen_amount, 2), 'cash_amount', round(p_seen_cash, 2), 'max_installments', p_seen_max),
    'confirmation_pending', true, 'confirmation_reason', p_reason, 'confirmation_detail', case when p_reason='other' then btrim(p_detail) else null end,
    'conflict', true,
    'late', late, 'receipt_path', null, 'driver_user_id', uid,
    'paid_at', greatest(least(coalesce(p_at, now()), now()), j.created_at), 'recorded_at', now());
  if previous is not null then
    result := result || jsonb_build_object('history',
      coalesce(previous->'history', '[]'::jsonb) || jsonb_build_array(previous - 'history'));
  end if;
  update public.logistics_jobs set payment_received = result where organization_id = p_org and id = p_job;
  return result;
end $$;

create or replace function public.driver_request_payment_confirmation_v1(
 p_org uuid, p_job uuid, p_op uuid, p_amount numeric, p_method uuid, p_installments integer, p_condition text,
 p_seen_amount numeric, p_seen_cash numeric, p_seen_max integer, p_at timestamptz, p_reason text, p_detail text)
returns jsonb language sql set search_path to '' as $$
 select private.driver_record_delivery_payment_v2(p_org,p_job,p_op,p_amount,p_method,p_installments,p_condition,p_seen_amount,p_seen_cash,p_seen_max,p_at,p_reason,p_detail)
$$;
revoke all on function private.driver_record_delivery_payment_v2(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz, text, text), public.driver_request_payment_confirmation_v1(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz, text, text) from public, anon, authenticated, service_role;
grant execute on function private.driver_record_delivery_payment_v2(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz, text, text), public.driver_request_payment_confirmation_v1(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz, text, text) to authenticated;

create or replace function private.delivery_payment_paid(p_org uuid, p_order uuid, p_job uuid)
returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce((select sum(i.settled_amount) from public.financial_entries f
           join public.financial_installments i on i.financial_entry_id = f.id and i.organization_id = f.organization_id
           where f.organization_id = p_org and f.origin_type = 'service_order' and f.origin_reference = p_order::text
             and f.entry_type = 'receivable' and f.cancelled_at is null and f.reversed_at is null), 0)
       + coalesce((select sum(r.total_amount) from public.financial_receipts r
           where r.organization_id = p_org and r.service_order_id = p_order and r.direction = 'received'
             and r.financial_entry_id is null), 0)
       + coalesce((select sum((j.payment_received->>'amount')::numeric) from public.logistics_jobs j
           where j.organization_id = p_org and j.order_id = p_order and j.kind = 'delivery'
             and j.id is distinct from p_job and j.payment_received is not null and coalesce(j.payment_received->>'confirmation_pending','false') <> 'true'), 0)
$$;


create or replace function private.order_delivery_payment(p_org uuid, p_order uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null or not private.has_effective_organization_permission(p_org, 'orders.complete') then
    raise exception 'Sem permissão para concluir a OS.' using errcode = '42501';
  end if;
  return (select j.payment_received || jsonb_build_object('job_id', j.id, 'status', j.status,
            'other_amount', coalesce((select sum((o.payment_received->>'amount')::numeric) from public.logistics_jobs o
              where o.organization_id = p_org and o.order_id = p_order and o.kind = 'delivery' and o.id <> j.id
                and o.payment_received is not null and coalesce(o.payment_received->>'confirmation_pending','false') <> 'true'), 0),
            'driver_name', (select e.full_name from public.employees e
              where e.organization_id = j.organization_id and e.profile_id = (j.payment_received->>'driver_user_id')::uuid limit 1))
          from public.logistics_jobs j
          where j.organization_id = p_org and j.order_id = p_order and j.kind = 'delivery' and j.payment_received is not null
          order by (j.status = 'cancelled'), j.payment_received->>'recorded_at' desc limit 1);
end $$;

create or replace function private.require_driver_operation_photo()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status is not distinct from old.status then return new;end if;
 if new.status in ('arrived','collected','delivered') then
  if not private.owns_logistics_shift(old.organization_id,old.shift_id) then
   if auth.uid() is null or not (
    private.can_access_field_tracking(old.organization_id,'field_tracking.view')
    and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')
   ) then raise exception 'Sem permissão para confirmar a operação logística.' using errcode='42501';end if;
   if length(btrim(coalesce(new.notes,'')))=0 then
    raise exception 'Informe o motivo da confirmação administrativa.' using errcode='23514';
   end if;
  end if;
  if old.requires_evidence and new.status in ('collected','delivered') and private.logistics_driver_photo(old.organization_id,old.id,old.shift_id,old.arrived_at,null) is null then
   raise exception 'Registre uma foto de evidência da operação antes de confirmar.' using errcode='23514';
  end if;
  if new.status='delivered' and old.collect_payment
     and coalesce(old.payment_received->>'confirmation_pending','false') <> 'true' and not exists(
    select 1 from storage.objects x where x.bucket_id='logistics-evidence'
     and x.name like old.organization_id::text||'/'||old.id::text||'/%/payment-%'
     and x.created_at>=coalesce(old.assigned_at,old.created_at)) then
   raise exception 'Anexe a foto do comprovante de pagamento antes de confirmar a entrega.' using errcode='23514';
  end if;
 end if;
 if old.requires_evidence and new.status='received' and old.status='collected' and auth.uid() is not null and not exists(
   select 1 from storage.objects x where x.bucket_id='logistics-evidence'
    and x.name like old.organization_id::text||'/'||old.id::text||'/'||auth.uid()::text||'/photo-%'
    and x.created_at>coalesce((select max((e->>'synced_at')::timestamptz) from jsonb_array_elements(old.events) e where e->>'status'='collected'),old.collected_at,old.created_at)) then
  raise exception 'Anexe a foto do recebimento na assistência antes de confirmar.' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function private.require_driver_operation_photo() from public,anon,authenticated;


-- Cada comprovante do motorista fica vinculado à OS; não apenas o último.
create or replace function private.link_confirmed_logistics_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
declare item record; mid uuid; tid uuid; obj storage.objects; photo text; receipt text;
begin
 if new.order_id is null or new.status is not distinct from old.status then return new;end if;
 if new.kind='delivery' and new.status='delivered' then
  photo:=private.logistics_driver_photo(new.organization_id,new.id,new.shift_id,new.arrived_at,greatest(new.finished_at,coalesce((new.events->-1->>'synced_at')::timestamptz,new.finished_at)));
  if photo is null then raise exception 'Evidência válida do motorista não encontrada.' using errcode='23514';end if;
 elsif new.kind='pickup' and new.status='received' and auth.uid() is not null then
  select x.name into receipt from storage.objects x where x.bucket_id='logistics-evidence'
   and x.name like new.organization_id::text||'/'||new.id::text||'/'||auth.uid()::text||'/photo-%'
   and x.created_at>coalesce((select max((e->>'synced_at')::timestamptz) from jsonb_array_elements(new.events) e where e->>'status'='collected'),new.collected_at,new.created_at) order by x.created_at desc,x.name limit 1;
 else return new;
 end if;
 for item in select * from (values
   (photo,case when private.active_order_exit_kind(new.organization_id,new.order_id)='unrepaired' then 'Evidência de devolução' else 'Evidência de entrega' end),
   (receipt,'Evidência de recebimento na assistência')
  ) as v(path,type_name) where v.path is not null
  union all
  select x.name, 'Comprovante de pagamento' from storage.objects x
   where new.kind='delivery' and new.status='delivered' and new.collect_payment
     and x.bucket_id='logistics-evidence'
     and x.name like new.organization_id::text||'/'||new.id::text||'/%/payment-%'
     and x.created_at>=coalesce(new.assigned_at,new.created_at)
  loop
  select * into obj from storage.objects where bucket_id='logistics-evidence' and name=item.path;
  insert into public.attachment_types(organization_id,name,is_active) values(new.organization_id,item.type_name,true)
  on conflict(organization_id,lower(btrim(name))) do update set is_active=true returning id into tid;
  insert into public.media(organization_id,bucket_id,storage_path,file_name,mime_type,file_size,uploaded_by,created_at)
  values(new.organization_id,'logistics-evidence',item.path,item.type_name||'.'||split_part(item.path,'.',2),
   obj.metadata->>'mimetype',nullif(obj.metadata->>'size','')::bigint,split_part(item.path,'/',3)::uuid,obj.created_at)
  on conflict(bucket_id,storage_path) do nothing returning id into mid;
  if mid is null then select id into mid from public.media where organization_id=new.organization_id and bucket_id='logistics-evidence' and storage_path=item.path;end if;
  if not exists(select 1 from public.service_order_situation_media where organization_id=new.organization_id and service_order_id=new.order_id and media_id=mid and attachment_type_id=tid) then
   insert into public.service_order_situation_media(organization_id,service_order_id,media_id,attachment_type_id,uploaded_by,created_at)
   values(new.organization_id,new.order_id,mid,tid,split_part(item.path,'/',3)::uuid,obj.created_at);
  end if;
  mid:=null;
 end loop;
 return new;
end $$;
revoke all on function private.link_confirmed_logistics_evidence() from public,anon,authenticated;
