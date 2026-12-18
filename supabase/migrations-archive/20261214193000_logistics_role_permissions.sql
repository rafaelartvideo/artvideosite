-- Separate requests from logistics administration. Existing manager and driver grants remain unchanged.
set local lock_timeout='3s';
set local statement_timeout='60s';

insert into public.permissions(key,label,description,module_name,sort_order)
values
 ('field_tracking.jobs.view','Consultar coletas e entregas','Consultar operações vinculadas às ordens de serviço às quais o usuário tem acesso. Não permite administrar a frota ou consultar rastreadores.','Logística — Coletas e entregas',3203),
 ('field_tracking.jobs.request_pickup','Solicitar coleta','Registrar coleta a partir de uma OS acessível.','Logística — Coletas e entregas',3204),
 ('field_tracking.jobs.request_delivery','Solicitar entrega','Registrar entrega a partir de uma OS acessível.','Logística — Coletas e entregas',3205)
on conflict(key) do update set label=excluded.label,description=excluded.description,module_name=excluded.module_name,sort_order=excluded.sort_order;

update public.permissions set module_name='Logística — Acesso',label='Acessar logística e visualizar rastreamento',description='Permite acessar o mapa de logística e visualizar os rastreadores da empresa.' where key='field_tracking.view';
update public.permissions set module_name='Logística — Gestão',label='Gerenciar logística',description='Acesso amplo de gestão, incluindo coletas, entregas, reagendamentos, cancelamentos, jornadas, frota, despesas e rastreadores. Requer acesso ao mapa.' where key='field_tracking.manage';
update public.permissions set module_name='Logística — Motoristas',label='Compartilhar própria localização',description='Permite compartilhar a localização do próprio dispositivo; não libera o rastreamento de outras pessoas.' where key='field_tracking.share';

-- Additive policies: keep the existing manager and assigned-driver paths.
-- The service order subquery runs as the caller, respecting existing order RLS.
create policy logistics_jobs_order_read on public.logistics_jobs for select to authenticated using (
 order_id is not null
 and private.can_access_field_tracking(organization_id,'field_tracking.jobs.view')
 and private.has_effective_organization_permission(organization_id,'orders.view')
 and exists(select 1 from public.service_orders o where o.organization_id=logistics_jobs.organization_id and o.id=logistics_jobs.order_id)
);

create policy logistics_jobs_order_request on public.logistics_jobs for insert to authenticated with check (
 order_id is not null and status='requested' and shift_id is null
 and private.can_access_field_tracking(organization_id,'field_tracking.jobs.view')
 and private.has_effective_organization_permission(organization_id,'orders.view')
 and (
  (kind='pickup' and private.can_access_field_tracking(organization_id,'field_tracking.jobs.request_pickup'))
  or (kind='delivery' and private.can_access_field_tracking(organization_id,'field_tracking.jobs.request_delivery'))
 )
 and exists(select 1 from public.service_orders o where o.organization_id=logistics_jobs.organization_id and o.id=logistics_jobs.order_id and o.cancelled_at is null)
);

-- Previously these write paths inferred authority from job visibility. Once
-- office staff can read jobs, explicitly retain the former manager/driver boundary.
alter policy logistics_incident_insert on public.logistics_incidents with check (
 exists(select 1 from public.logistics_jobs j
 where j.organization_id=logistics_incidents.organization_id and j.id=logistics_incidents.job_id
 and j.status not in ('received','delivered','cancelled')
 and ((private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage'))
 or private.owns_logistics_shift(j.organization_id,j.shift_id)))
);

create or replace function private.logistics_evidence_access(p_name text,p_write boolean)
returns boolean language sql stable security invoker set search_path='' as $$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/((photo|label)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (
  split_part(p_name,'/',3)=(select auth.uid())::text
  and ((private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')) or private.owns_logistics_shift(j.organization_id,j.shift_id))
  and (j.status='arrived' or (split_part(p_name,'/',4) like 'label-%' and j.status in ('requested','assigned','loaded') and private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')))
 )))
$$;
