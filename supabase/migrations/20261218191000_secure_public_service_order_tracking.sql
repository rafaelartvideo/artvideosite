-- Rastreio público de OS sem enumeração por número sequencial (fase 1, aditiva).
--
-- Antes: public.track_service_order(p_os_number, p_tracking_token default null) é executável
-- por anon e o site envia o token nulo, então qualquer pessoa consulta qualquer OS pelo número.
--
-- Depois desta migration (compatível com o site atual, que continua funcionando):
-- 1. Link privado: public.track_service_order_by_token_v1(uuid). O token é o
--    service_orders.tracking_token já existente (UUID aleatório, 122 bits, não nulo em todas as OS).
-- 2. Comprovantes antigos (só o número): número da OS + 4 últimos dígitos do telefone ou WhatsApp
--    do cliente, validados por public.service_order_tracking_lookup_v1, executável SOMENTE por
--    service_role (chamada pela Edge Function service-order-tracking, que gera a chave de limite
--    a partir do IP sem guardá-lo). Limites: 5 falhas por origem (bloqueio de 15 min) e 10 falhas
--    por OS em 24 h (bloqueio da consulta legada daquela OS por 24 h). Sucesso devolve o token,
--    e o site passa a usar o link privado.
-- 3. A revogação de anon em public.track_service_order fica em
--    docs/audits/sql/2026-12-18-track-service-order-revoke.candidate.sql (fase 2), para aplicar
--    SOMENTE depois que o novo front-end estiver publicado.
begin;

create or replace function private.service_order_public_tracking_v1(p_order_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_artvideo_organization_id constant uuid := public.artvideo_organization_id();
  v_order record;
  v_history jsonb;
  v_items jsonb;
  v_services text;
  v_products text;
begin
  if p_order_id is null then return null; end if;
  select so.id, so.os_number, so.created_at, so.updated_at, so.scheduled_at, so.completed_at,
         coalesce(gs.name,ss.title,'') as service_title,
         case when lower(coalesce(st.name,'')) in ('fechada','cancelada') then st.name
           else coalesce(sit.name,st.name,'Em andamento') end as current_status,
         coalesce(nullif(ce.equipment_type_name,''),et.name,'') as equipment_type,
         coalesce(nullif(ce.equipment_brand_name,''),eb.name,'') as equipment_brand,
         coalesce(nullif(ce.equipment_model_name,''),em.name,nullif(so.model,''),'') as equipment_model,
         coalesce(pr.name,'') as product_title
    into v_order
  from public.service_orders so
  left join public.general_services gs on gs.id=so.general_service_id and gs.organization_id=so.organization_id
  left join public.services ss on ss.id=so.service_id and ss.organization_id=so.organization_id
  left join public.order_statuses st on st.id=so.status_id and st.organization_id=so.organization_id
  left join public.os_situations sit on sit.id=so.situation_id and sit.organization_id=so.organization_id
  left join public.customer_equipments ce on ce.id=so.customer_equipment_id and ce.organization_id=so.organization_id
  left join public.equipment_types et on et.id=so.equipment_type_id and et.organization_id=so.organization_id
  left join public.equipment_brands eb on eb.id=so.equipment_brand_id and eb.organization_id=so.organization_id
  left join public.equipment_models em on em.id=so.equipment_model_id and em.organization_id=so.organization_id
  left join public.products pr on pr.id=so.product_id and pr.organization_id=so.organization_id
  where so.organization_id=v_artvideo_organization_id
    and so.id=p_order_id
  limit 1;

  if not found then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'created_at',h.created_at,'notes',h.note,'order_status',jsonb_build_object('name',st.name))
    order by h.created_at),'[]'::jsonb)
  into v_history
  from public.service_order_status_history h
  left join public.order_statuses st on st.id=h.to_status_id and st.organization_id=v_artvideo_organization_id
  where h.organization_id=v_artvideo_organization_id and h.service_order_id=v_order.id
    and h.visible_to_customer=true;

  select coalesce(jsonb_agg(jsonb_build_object('title',q.title_snapshot,'type',q.item_type)
    order by q.created_at),'[]'::jsonb)
  into v_items
  from (select title_snapshot,item_type,created_at from public.service_order_items
        where organization_id=v_artvideo_organization_id and service_order_id=v_order.id
          and item_type in ('service','custom_service','product')
          and nullif(btrim(coalesce(title_snapshot,'')),'') is not null
        order by created_at limit 12) q;

  select string_agg(distinct title_snapshot,', ') filter(where item_type in ('service','custom_service')),
         string_agg(distinct title_snapshot,', ') filter(where item_type='product')
  into v_services,v_products
  from public.service_order_items
  where organization_id=v_artvideo_organization_id and service_order_id=v_order.id;

  return jsonb_build_object(
    'id',v_order.id,'os_number',v_order.os_number,'created_at',v_order.created_at,
    'updated_at',v_order.updated_at,'status',v_order.current_status,
    'title',coalesce(nullif(v_services,''),nullif(v_order.service_title,''),'Assistência técnica'),
    'product_title',coalesce(nullif(v_products,''),nullif(v_order.product_title,'')),
    'equipment',nullif(concat_ws(' ',nullif(v_order.equipment_type,''),nullif(v_order.equipment_brand,''),nullif(v_order.equipment_model,'')),''),
    'items',v_items,'estimated_delivery',v_order.scheduled_at,
    'completed_at',v_order.completed_at,'history',v_history
  );
end;
$function$;
revoke all on function private.service_order_public_tracking_v1(uuid) from public, anon, authenticated;
grant execute on function private.service_order_public_tracking_v1(uuid) to service_role;

create or replace function public.track_service_order_by_token_v1(p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $fn$
declare
  v_order_id uuid;
begin
  if p_token is null then return null; end if;
  select so.id into v_order_id
    from public.service_orders so
   where so.organization_id = public.artvideo_organization_id()
     and so.tracking_token = p_token
   limit 1;
  if v_order_id is null then return null; end if;
  return private.service_order_public_tracking_v1(v_order_id);
end;
$fn$;
revoke all on function public.track_service_order_by_token_v1(uuid) from public;
grant execute on function public.track_service_order_by_token_v1(uuid) to anon, authenticated, service_role;

-- tracking_token já tem índice único (service_orders_tracking_token_key): busca por token não precisa de outro.

create table if not exists private.service_order_tracking_attempts (
  rate_key text primary key check (rate_key ~ '^[a-f0-9]{64}$'),
  attempts integer not null default 0,
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists private.service_order_tracking_os_failures (
  organization_id uuid not null,
  os_number text not null,
  failures integer not null default 0,
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (organization_id, os_number)
);
alter table private.service_order_tracking_attempts enable row level security;
alter table private.service_order_tracking_os_failures enable row level security;
revoke all on private.service_order_tracking_attempts from public, anon, authenticated;
revoke all on private.service_order_tracking_os_failures from public, anon, authenticated;
grant select, insert, update, delete on private.service_order_tracking_attempts to service_role;
grant select, insert, update, delete on private.service_order_tracking_os_failures to service_role;

create or replace function public.service_order_tracking_lookup_v1(
  p_os_number text, p_phone_last4 text, p_rate_key text
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $fn$
declare
  v_org uuid := public.artvideo_organization_id();
  v_os text := upper(btrim(coalesce(p_os_number, '')));
  v_order record;
  v_blocked timestamptz;
  v_os_blocked timestamptz;
begin
  if v_os !~ '^[A-Z0-9-]{1,20}$'
     or coalesce(p_phone_last4, '') !~ '^[0-9]{4}$'
     or coalesce(p_rate_key, '') !~ '^[a-f0-9]{64}$' then
    return null;
  end if;

  insert into private.service_order_tracking_attempts (rate_key) values (p_rate_key)
    on conflict (rate_key) do nothing;
  select blocked_until into v_blocked
    from private.service_order_tracking_attempts where rate_key = p_rate_key for update;
  if v_blocked > now() then return null; end if;

  select blocked_until into v_os_blocked
    from private.service_order_tracking_os_failures
   where organization_id = v_org and os_number = v_os;

  select so.id, so.tracking_token, c.phone, c.whatsapp into v_order
    from public.service_orders so
    left join public.customers c on c.id = so.customer_id and c.organization_id = so.organization_id
   where so.organization_id = v_org and upper(so.os_number) = v_os
   limit 1;

  if (v_os_blocked is null or v_os_blocked <= now())
     and v_order.id is not null
     and p_phone_last4 in (
       right(regexp_replace(coalesce(v_order.phone, ''), '[^0-9]', '', 'g'), 4),
       right(regexp_replace(coalesce(v_order.whatsapp, ''), '[^0-9]', '', 'g'), 4)
     ) then
    delete from private.service_order_tracking_attempts where rate_key = p_rate_key;
    delete from private.service_order_tracking_os_failures
     where organization_id = v_org and os_number = v_os;
    return v_order.tracking_token;
  end if;

  -- Depois que um bloqueio expira, a contagem recomeça do zero.
  update private.service_order_tracking_attempts
     set attempts = case when v_blocked is not null then 1 else least(attempts + 1, 5) end,
         blocked_until = case
           when (case when v_blocked is not null then 1 else attempts + 1 end) >= 5
           then now() + interval '15 minutes' else null end,
         updated_at = now()
   where rate_key = p_rate_key;

  if v_order.id is not null then
    insert into private.service_order_tracking_os_failures (organization_id, os_number, failures)
      values (v_org, v_os, 1)
    on conflict (organization_id, os_number) do update
      set failures = case when private.service_order_tracking_os_failures.window_started_at < now() - interval '24 hours'
                          then 1 else private.service_order_tracking_os_failures.failures + 1 end,
          window_started_at = case when private.service_order_tracking_os_failures.window_started_at < now() - interval '24 hours'
                                   then now() else private.service_order_tracking_os_failures.window_started_at end,
          blocked_until = case
            when private.service_order_tracking_os_failures.window_started_at >= now() - interval '24 hours'
             and private.service_order_tracking_os_failures.failures + 1 >= 10
            then now() + interval '24 hours'
            else private.service_order_tracking_os_failures.blocked_until end,
          updated_at = now();
  end if;
  return null;
end;
$fn$;
revoke all on function public.service_order_tracking_lookup_v1(text, text, text) from public, anon, authenticated;
grant execute on function public.service_order_tracking_lookup_v1(text, text, text) to service_role;

create or replace function private.service_order_tracking_cleanup_v1()
returns void
language sql security definer set search_path = ''
as $fn$
  delete from private.service_order_tracking_attempts where updated_at < now() - interval '2 days';
  delete from private.service_order_tracking_os_failures where updated_at < now() - interval '3 days';
$fn$;
revoke all on function private.service_order_tracking_cleanup_v1() from public, anon, authenticated;

select cron.schedule(
  'service-order-tracking-attempts-cleanup',
  '25 3 * * *',
  $job$select private.service_order_tracking_cleanup_v1();$job$
);

commit;
