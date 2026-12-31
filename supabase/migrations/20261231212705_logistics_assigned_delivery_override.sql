-- Exceção temporária e isolada por organização: a atribuição à jornada ativa
-- autoriza a entrega de uma OS ainda não solucionada. Reversão imediata:
-- DELETE FROM private.logistics_delivery_assignment_override WHERE organization_id IN
-- (SELECT id FROM public.organizations WHERE slug = 'artvideo');
create table private.logistics_delivery_assignment_override (
 organization_id uuid primary key references public.organizations(id) on delete cascade
);
alter table private.logistics_delivery_assignment_override enable row level security;
revoke all on private.logistics_delivery_assignment_override from public, anon, authenticated;
insert into private.logistics_delivery_assignment_override(organization_id)
select id from public.organizations where slug='artvideo'
on conflict do nothing;

create function private.logistics_assigned_delivery_allowed(p_org uuid,p_shift uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from private.logistics_delivery_assignment_override e
  join public.logistics_shifts s on s.organization_id=e.organization_id
  where e.organization_id=p_org and s.id=p_shift
    and s.started_at is not null and s.ended_at is null
    and not s.start_pending and s.cancel_reason is null
 )
$$;
revoke all on function private.logistics_assigned_delivery_allowed(uuid,uuid) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION private.order_released_for_delivery(p_org uuid, p_order uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select coalesce((
  select o.cancelled_at is null and o.completed_at is null
   and (o.is_solved is true
        or exists (select 1 from public.logistics_jobs j
                   where j.organization_id=o.organization_id and j.order_id=o.id
                     and j.kind='delivery' and j.status in ('assigned','loaded','arrived')
                     and j.assigned_at is not null
                     and private.logistics_assigned_delivery_allowed(j.organization_id,j.shift_id))
        or coalesce(private.active_order_exit_kind(o.organization_id,o.id),'')='unrepaired'
        or exists(select 1 from public.service_order_quote_proposals q
                  where q.organization_id=o.organization_id and q.service_order_id=o.id
                    and q.status='rejected' and q.applied_at is null))
   and not (cardinality(o.equipment_provisional_fields)>0 and o.equipment_received_at is null)
   and coalesce(private.active_order_exit_kind(o.organization_id,o.id),'')<>'disposal'
  from public.service_orders o
  where o.organization_id=p_org and o.id=p_order
 ),false)
$function$;

CREATE OR REPLACE FUNCTION private.guard_logistics_displacement_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j public.logistics_jobs; o public.service_orders;
begin
 select * into j from public.logistics_jobs where id=new.job_id and organization_id=new.organization_id and shift_id=new.shift_id;
 if j.order_id is null then return new; end if;
 select * into o from public.service_orders where organization_id=j.organization_id and id=j.order_id for update;
 if not found or o.completed_at is not null or o.cancelled_at is not null then raise exception 'OS encerrada ou indisponível.' using errcode='23514';end if;
 if j.kind='delivery' and not o.is_solved
 and not (j.assigned_at is not null and j.status in ('assigned','loaded','arrived')
          and private.logistics_assigned_delivery_allowed(j.organization_id,j.shift_id))
 and coalesce(private.active_order_exit_kind(o.organization_id,o.id),'')<>'unrepaired'
 and not exists(select 1 from public.service_order_quote_proposals q where q.organization_id=o.organization_id and q.service_order_id=o.id and q.status='rejected' and q.applied_at is null) then
 raise exception 'Solucione a OS antes de iniciar a entrega.' using errcode='23514';end if;
 if j.kind='delivery' and cardinality(o.equipment_provisional_fields)>0 and o.equipment_received_at is null then
  raise exception 'Confirme o recebimento do equipamento antes de iniciar a entrega.' using errcode='23514';end if;
 if j.kind='delivery' and coalesce(private.active_order_exit_kind(o.organization_id,o.id),'')='disposal' then
  raise exception 'Esta OS está em fluxo de descarte.' using errcode='23514';end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION private.guard_logistics_order_lifecycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.service_orders; v_exit text; v_changed boolean;
begin
  if tg_op='UPDATE' then
    if to_jsonb(new) is distinct from to_jsonb(old)
       and to_jsonb(new) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[]
         = to_jsonb(old) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[] then
      return new;
    end if;
  end if;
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
 if (tg_op='INSERT' or (tg_op='UPDATE' and (new.kind is distinct from old.kind or new.order_id is distinct from old.order_id))) and exists(select 1 from public.logistics_jobs j where j.organization_id=o.organization_id and j.order_id=o.id and j.id<>new.id and j.kind='delivery' and j.status='delivered') then
 raise exception 'A entrega desta OS já foi confirmada. Use o fluxo de retorno para um novo atendimento.' using errcode='23514';end if;
 if v_changed and new.kind='delivery' and new.status in ('loaded','arrived','delivered') then
  if not o.is_solved
     and not coalesce((tg_op='UPDATE' and old.status in ('assigned','loaded','arrived')
       and old.order_id=new.order_id and old.kind=new.kind and old.shift_id=new.shift_id
       and new.assigned_at is not null
       and private.logistics_assigned_delivery_allowed(new.organization_id,new.shift_id)),false)
     and coalesce(v_exit,'')<>'unrepaired' and not exists(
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
end $function$;
