-- Union Motorista (aplicativo Flutter nativo).
-- Somente aditiva: nenhuma tabela, coluna ou dado existente é removido ou alterado.
-- Reversão documentada no fim do arquivo.
--
-- 1. Equipamento liberado para entrega (regra única, usada pela trava e pelo aplicativo).
-- 2. Trava: o motorista não inicia/confirma entrega de equipamento não liberado.
-- 3. Livro de operações do motorista (idempotência, coordenadas e hora do aparelho).
-- 4. RPCs: snapshot da jornada, avanço idempotente, despesa idempotente, GPS e evidências.

------------------------------------------------------------------------------
-- 1. Liberação para entrega
------------------------------------------------------------------------------
-- Liberado = OS ativa e (solucionada, ou saída sem reparo/devolução de orçamento recusado).
CREATE OR REPLACE FUNCTION private.order_released_for_delivery(p_org uuid, p_order uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 select coalesce((
  select o.cancelled_at is null and o.completed_at is null
   and (o.is_solved is true
        or o.closure_outcome in ('returned_unrepaired','rejected_quote_return')
        or private.active_order_exit_kind(o.organization_id,o.id)='unrepaired')
  from public.service_orders o
  where o.organization_id=p_org and o.id=p_order
 ),false)
$$;
revoke all on function private.order_released_for_delivery(uuid,uuid) from public,anon,authenticated;

------------------------------------------------------------------------------
-- 2. Trava de entrega não liberada (gestão logística mantém a prerrogativa de corrigir)
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.guard_driver_delivery_release()
RETURNS trigger
LANGUAGE plpgsql SET search_path TO ''
AS $$
begin
 if new.kind='delivery' and new.order_id is not null
    and new.status is distinct from old.status and new.status in ('loaded','arrived','delivered')
    and not (private.can_access_field_tracking(old.organization_id,'field_tracking.view')
             and private.can_access_field_tracking(old.organization_id,'field_tracking.manage'))
    and not private.order_released_for_delivery(new.organization_id,new.order_id) then
  raise exception 'Este equipamento ainda não foi liberado para entrega.' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function private.guard_driver_delivery_release() from public,anon,authenticated;
drop trigger if exists a_driver_delivery_release on public.logistics_jobs;
create trigger a_driver_delivery_release before update on public.logistics_jobs
 for each row execute function private.guard_driver_delivery_release();

------------------------------------------------------------------------------
-- 3. Livro de operações do motorista
------------------------------------------------------------------------------
create table if not exists public.logistics_driver_operations (
 op_id uuid primary key,
 organization_id uuid not null,
 job_id uuid not null,
 shift_id uuid not null,
 actor_id uuid not null,
 target text not null check (target in ('displacement','arrived','collected','delivered')),
 device_at timestamptz not null,
 received_at timestamptz not null default now(),
 latitude double precision check (latitude is null or latitude between -90 and 90),
 longitude double precision check (longitude is null or longitude between -180 and 180),
 accuracy_m numeric check (accuracy_m is null or accuracy_m >= 0),
 result jsonb not null default '{}'::jsonb,
 constraint logistics_driver_operations_job_fk foreign key (organization_id,job_id)
  references public.logistics_jobs(organization_id,id) on delete restrict
);
create index if not exists logistics_driver_operations_job on public.logistics_driver_operations (organization_id,job_id,device_at);
alter table public.logistics_driver_operations enable row level security;
create policy logistics_driver_operations_read on public.logistics_driver_operations for select to authenticated
 using (private.can_access_field_tracking(organization_id,'field_tracking.view')
        and private.can_access_field_tracking(organization_id,'field_tracking.manage'));
revoke all on table public.logistics_driver_operations from public,anon,authenticated;
grant select on table public.logistics_driver_operations to authenticated;

-- Despesas enviadas pelo aplicativo: chave do cliente evita duplicidade em reenvios.
alter table public.logistics_expenses add column if not exists client_op_id uuid;
create unique index if not exists logistics_expenses_client_op on public.logistics_expenses (organization_id,client_op_id) where client_op_id is not null;

-- Ligação entre evidência do motorista e anexo da OS (copiado uma única vez).
create table if not exists public.logistics_evidence_order_links (
 organization_id uuid not null,
 source_path text not null,
 job_id uuid not null,
 order_id uuid not null,
 media_id uuid,
 created_at timestamptz not null default now(),
 primary key (organization_id,source_path)
);
alter table public.logistics_evidence_order_links enable row level security;
revoke all on table public.logistics_evidence_order_links from public,anon,authenticated;

------------------------------------------------------------------------------
-- Hora e coordenadas do aparelho nas colunas e no histórico da operação
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.apply_driver_device_time()
RETURNS trigger
LANGUAGE plpgsql SET search_path TO ''
AS $$
declare v jsonb; at timestamptz; n integer;
begin
 if new.status is not distinct from old.status then return new; end if;
 v:=nullif(current_setting('app.driver_op',true),'')::jsonb;
 if v is null or v->>'job' is distinct from new.id::text then return new; end if;
 at:=(v->>'at')::timestamptz;
 if new.status='loaded' then new.loaded_at:=at;
 elsif new.status='arrived' then new.arrived_at:=at;
 elsif new.status='collected' then new.collected_at:=at;
 elsif new.status in ('received','delivered','cancelled') then new.finished_at:=at;
 end if;
 n:=jsonb_array_length(new.events);
 if n>0 then
  new.events:=jsonb_set(new.events,array[(n-1)::text],(new.events->(n-1)) || jsonb_build_object(
   'at',at,'synced_at',now(),'op',v->'op','lat',v->'lat','lon',v->'lon','accuracy_m',v->'accuracy','source','driver_app'));
 end if;
 return new;
end $$;
revoke all on function private.apply_driver_device_time() from public,anon,authenticated;
drop trigger if exists zz_driver_device_time on public.logistics_jobs;
create trigger zz_driver_device_time before update on public.logistics_jobs
 for each row execute function private.apply_driver_device_time();

------------------------------------------------------------------------------
-- 4a. Avanço idempotente de operação
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_advance_job_v1(
 p_org uuid, p_job uuid, p_target text, p_op uuid,
 p_lat double precision DEFAULT NULL, p_lon double precision DEFAULT NULL, p_accuracy numeric DEFAULT NULL,
 p_at timestamptz DEFAULT NULL, p_recipient text DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
declare
 uid uuid:=(select auth.uid());
 j public.logistics_jobs%rowtype;
 s public.logistics_shifts%rowtype;
 prior public.logistics_driver_operations%rowtype;
 at timestamptz; floor_at timestamptz; res jsonb; done boolean:=false; dis timestamptz;
 rank_now integer; rank_target integer;
begin
 if uid is null then raise exception 'Sessão indisponível.' using errcode='42501'; end if;
 if p_op is null or p_target is null or p_target not in ('displacement','arrived','collected','delivered') then
  raise exception 'Operação inválida.' using errcode='22023';
 end if;
 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job for update;
 if not found or j.shift_id is null or not private.owns_logistics_shift(p_org,j.shift_id) then
  raise exception 'Operação indisponível para este motorista.' using errcode='42501';
 end if;
 select * into prior from public.logistics_driver_operations where op_id=p_op;
 if found then
  if prior.actor_id<>uid or prior.job_id<>p_job or prior.organization_id<>p_org then
   raise exception 'Operação indisponível para este motorista.' using errcode='42501';
  end if;
  return prior.result || jsonb_build_object('duplicate',true);
 end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=j.shift_id and ended_at is null;
 if not found then raise exception 'Jornada encerrada.' using errcode='23514'; end if;
 if s.start_pending then raise exception 'Aguarde o motorista iniciar a jornada.' using errcode='23514'; end if;
 if j.status='cancelled' then raise exception 'Operação cancelada pela gestão.' using errcode='23514'; end if;
 if (p_target='collected' and j.kind<>'pickup') or (p_target='delivered' and j.kind<>'delivery') then
  raise exception 'Etapa incompatível com o tipo da operação.' using errcode='22023';
 end if;
 if p_target<>'displacement' and (p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180)) then
  raise exception 'Localização obrigatória para confirmar a etapa.' using errcode='22023';
 end if;
 if p_accuracy is not null and p_accuracy<0 then raise exception 'Precisão inválida.' using errcode='22023'; end if;
 if p_target in ('collected','delivered') and length(btrim(coalesce(p_recipient,'')))<2 then
  raise exception 'Informe quem entregou ou recebeu o aparelho.' using errcode='22023';
 end if;
 -- Hora do aparelho, limitada ao intervalo plausível e sempre crescente no histórico.
 floor_at:=greatest(s.started_at,coalesce((select max(x.device_at) from public.logistics_driver_operations x where x.organization_id=p_org and x.job_id=p_job),s.started_at));
 at:=coalesce(p_at,now());
 if at>now() then at:=now(); end if;
 if at<floor_at then at:=floor_at; end if;

 -- Posição de cada passo: ordem monotônica pickup assigned→arrived→collected→received; delivery assigned→loaded→arrived→delivered.
 rank_now:=case j.status when 'assigned' then 0 when 'loaded' then 1 when 'arrived' then 2 when 'collected' then 3 when 'delivered' then 3 when 'received' then 4 else -1 end;
 rank_target:=case p_target when 'displacement' then 1 when 'arrived' then 2 else 3 end;
 if p_target='displacement' and j.kind='pickup' then rank_target:=0; end if;

 if p_target='displacement' then
  select d.started_at into dis from public.logistics_displacements d where d.organization_id=p_org and d.job_id=p_job;
  if dis is not null or j.status not in ('assigned','loaded') then
   done:=true;
  else
   perform private.driver_start_displacement(p_org,p_job);
  end if;
 elsif rank_now>=rank_target then
  done:=true;            -- já aplicado anteriormente (reenvio ou outro aparelho)
 else
  if p_target='arrived' and not ((j.kind='pickup' and j.status='assigned') or (j.kind='delivery' and j.status='loaded')) then
   raise exception 'Inicie o deslocamento antes de confirmar a chegada.' using errcode='23514';
  end if;
  if p_target in ('collected','delivered') and j.status<>'arrived' then
   raise exception 'Confirme a chegada antes de registrar a operação.' using errcode='23514';
  end if;
  perform set_config('app.driver_op',jsonb_build_object('job',p_job,'at',at,'op',p_op,'lat',p_lat,'lon',p_lon,'accuracy',p_accuracy)::text,true);
  update public.logistics_jobs set status=p_target,
   recipient=case when p_target in ('collected','delivered') then left(btrim(p_recipient),200) else recipient end,
   notes=case when nullif(btrim(coalesce(p_notes,'')),'') is not null then left(btrim(p_notes),1000) else notes end
  where organization_id=p_org and id=p_job and status=j.status;
  perform set_config('app.driver_op','',true);
 end if;

 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job;
 res:=jsonb_build_object('job_id',j.id,'status',j.status,'applied',not done,'arrived_at',j.arrived_at,'collected_at',j.collected_at,'finished_at',j.finished_at,'loaded_at',j.loaded_at);
 insert into public.logistics_driver_operations(op_id,organization_id,job_id,shift_id,actor_id,target,device_at,latitude,longitude,accuracy_m,result)
 values(p_op,p_org,p_job,j.shift_id,uid,p_target,at,p_lat,p_lon,p_accuracy,res);
 return res || jsonb_build_object('duplicate',false);
end $$;
revoke all on function public.driver_advance_job_v1(uuid,uuid,text,uuid,double precision,double precision,numeric,timestamptz,text,text) from public,anon;
grant execute on function public.driver_advance_job_v1(uuid,uuid,text,uuid,double precision,double precision,numeric,timestamptz,text,text) to authenticated;

------------------------------------------------------------------------------
-- 4b. Despesa idempotente
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_add_expense_v1(
 p_org uuid, p_shift uuid, p_op uuid, p_category text, p_amount numeric, p_description text, p_liters numeric DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
declare uid uuid:=(select auth.uid()); eid uuid;
begin
 if uid is null or p_op is null or not private.owns_logistics_shift(p_org,p_shift) then
  raise exception 'Jornada indisponível.' using errcode='42501';
 end if;
 select id into eid from public.logistics_expenses where organization_id=p_org and client_op_id=p_op;
 if eid is not null then return eid; end if;
 if not exists(select 1 from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is null) then
  raise exception 'Jornada encerrada.' using errcode='23514';
 end if;
 insert into public.logistics_expenses(organization_id,shift_id,category,amount,description,liters,created_by,client_op_id)
 values(p_org,p_shift,p_category,p_amount,btrim(p_description),case when p_category='fuel' then p_liters end,uid,p_op)
 returning id into eid;
 return eid;
end $$;
revoke all on function public.driver_add_expense_v1(uuid,uuid,uuid,text,numeric,text,numeric) from public,anon;
grant execute on function public.driver_add_expense_v1(uuid,uuid,uuid,text,numeric,text,numeric) to authenticated;

------------------------------------------------------------------------------
-- 4c. Snapshot completo da jornada (uma chamada; base do funcionamento offline)
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_app_snapshot_v1(p_org uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
declare uid uuid:=(select auth.uid()); ctx jsonb; sid uuid; jobs jsonb; plan jsonb;
begin
 if uid is null then return null; end if;
 ctx:=private.driver_portal_context(p_org);
 if ctx is null then return null; end if;
 sid:=(ctx->'shift'->>'id')::uuid;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.window_start nulls last,x.id),'[]'::jsonb) into jobs from (
  select j.id,j.order_id,j.order_number,j.kind,j.status,j.address,j.window_start,j.window_end,j.notes,j.recipient,
   j.loaded_at,j.arrived_at,j.collected_at,j.finished_at,
   case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) end as customer_name,
   case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) end as customer_phone,
   jsonb_build_object(
    'type',coalesce(nullif(ce.equipment_type_name,''),et.name,split_part(j.pickup_equipment,' · ',1)),
    'brand',coalesce(nullif(ce.equipment_brand_name,''),eb.name,nullif(split_part(j.pickup_equipment,' · ',2),'')),
    'model',coalesce(nullif(ce.equipment_model_name,''),em.name,o.model)) as equipment,
   case when j.kind='delivery' and j.status in ('assigned','loaded','arrived') then (
     select m.storage_path from public.service_order_media l
     join public.media m on m.id=l.media_id and m.organization_id=j.organization_id
     where l.service_order_id=o.id and l.sort_order>=500 and l.sort_order<1000
       and m.bucket_id='service-images' and nullif(m.storage_path,'') is not null
     order by l.sort_order,l.id limit 1) end as label_path,
   case when j.kind='delivery' and j.order_id is not null then private.order_released_for_delivery(j.organization_id,j.order_id) else true end as released,
   (select d.started_at from public.logistics_displacements d where d.organization_id=j.organization_id and d.job_id=j.id) as displacement_at,
   exists(select 1 from storage.objects x where x.bucket_id='logistics-evidence'
     and x.name like j.organization_id::text||'/'||j.id::text||'/'||uid::text||'/photo-%'
     and x.created_at>=coalesce(j.arrived_at,j.created_at)) as has_photo
  from public.logistics_jobs j
  left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id
  left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id
  left join public.customer_equipments ce on ce.id=o.customer_equipment_id and ce.organization_id=j.organization_id
  left join public.equipment_types et on et.id=coalesce(o.equipment_type_id,j.pickup_equipment_type_id) and et.organization_id=j.organization_id
  left join public.equipment_brands eb on eb.id=o.equipment_brand_id and eb.organization_id=j.organization_id
  left join public.equipment_models em on em.id=o.equipment_model_id and em.organization_id=j.organization_id
  where j.organization_id=p_org and j.shift_id=sid
  order by j.window_start nulls last,j.id limit 201
 ) x;
 select to_jsonb(p) into plan from (
  select rp.stops,rp.origin_address,rp.origin_lat,rp.origin_lon,rp.destination,rp.return_to_origin
  from public.logistics_route_plans rp where rp.organization_id=p_org and rp.shift_id=sid
  order by rp.created_at desc,rp.id desc limit 1) p;
 return ctx || jsonb_build_object('jobs',jobs,'plan',coalesce(plan,'{}'::jsonb),'server_time',now());
end $$;
revoke all on function public.driver_app_snapshot_v1(uuid) from public,anon;
grant execute on function public.driver_app_snapshot_v1(uuid) to authenticated;

------------------------------------------------------------------------------
-- 4d. GPS do aplicativo: credencial do rastreador da jornada (sem digitação manual)
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_enroll_app_tracker_v1(p_org uuid, p_shift uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
declare uid uuid:=(select auth.uid()); s public.logistics_shifts%rowtype; t public.field_tracking_units%rowtype; ident text;
begin
 if uid is null or not private.owns_logistics_shift(p_org,p_shift) then
  raise exception 'Jornada indisponível.' using errcode='42501';
 end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is null for update;
 if not found then raise exception 'Jornada indisponível.' using errcode='23514'; end if;
 select * into t from public.field_tracking_units where organization_id=p_org and id=s.tracker_id and is_active for update;
 if not found then raise exception 'GPS indisponível. Solicite a vinculação do rastreador.' using errcode='23514'; end if;
 if t.unit_type<>'device' or t.tracking_provider<>'traccar_client' or t.linked_user_id is distinct from uid then
  raise exception 'Esta jornada usa outro tipo de rastreador. Peça à gestão para vincular o rastreador do aplicativo.' using errcode='42501';
 end if;
 ident:='UW-'||upper(replace(gen_random_uuid()::text,'-',''))||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
 update public.field_tracking_units
 set traccar_unique_id_hash=encode(extensions.digest('traccar:'||ident,'sha256'),'hex'),
     traccar_unique_id_hint=right(ident,6),device_label='Aplicativo Union Motorista',
     is_sharing=false,last_seen_at=null
 where organization_id=p_org and id=t.id;
 return ident;
end $$;
revoke all on function public.driver_enroll_app_tracker_v1(uuid,uuid) from public,anon;
grant execute on function public.driver_enroll_app_tracker_v1(uuid,uuid) to authenticated;

------------------------------------------------------------------------------
-- 4e. Evidências do motorista aproveitadas na OS (consumido pela Edge Function)
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_evidence_sources_v1(p_org uuid, p_job uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
declare uid uuid:=(select auth.uid()); j public.logistics_jobs%rowtype; files jsonb;
begin
 if uid is null then raise exception 'Sessão indisponível.' using errcode='42501'; end if;
 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job;
 if not found or j.shift_id is null or not private.owns_logistics_shift(p_org,j.shift_id) or j.order_id is null
    or j.status not in ('collected','received','delivered') then
  raise exception 'Evidências indisponíveis para esta operação.' using errcode='42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('path',o.name,'created_at',o.created_at) order by o.created_at,o.name),'[]'::jsonb) into files
 from storage.objects o
 where o.bucket_id='logistics-evidence'
   and o.name like p_org::text||'/'||p_job::text||'/'||uid::text||'/photo-%'
   and o.created_at>=coalesce(j.arrived_at,j.created_at)
   and not exists(select 1 from public.logistics_evidence_order_links l where l.organization_id=p_org and l.source_path=o.name);
 return jsonb_build_object('order_id',j.order_id,'kind',j.kind,'status',j.status,'files',files);
end $$;
revoke all on function public.driver_evidence_sources_v1(uuid,uuid) from public,anon;
grant execute on function public.driver_evidence_sources_v1(uuid,uuid) to authenticated;

-- Reversão (manual, se necessário):
--   drop trigger zz_driver_device_time, a_driver_delivery_release on public.logistics_jobs;
--   drop function public.driver_advance_job_v1, driver_add_expense_v1, driver_app_snapshot_v1,
--     driver_enroll_app_tracker_v1, driver_evidence_sources_v1;
--   drop function private.apply_driver_device_time, guard_driver_delivery_release, order_released_for_delivery;
--   Tabelas logistics_driver_operations e logistics_evidence_order_links e a coluna
--   logistics_expenses.client_op_id guardam histórico: remover apenas com autorização expressa.
