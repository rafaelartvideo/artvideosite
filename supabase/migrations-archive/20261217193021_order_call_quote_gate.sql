-- Authoritative, read-only preflight for calls originating from an OS.
create or replace function private.order_call_quote_gate_v1(p_org uuid,p_order uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare o public.service_orders%rowtype; q public.service_order_quote_proposals%rowtype; required boolean;
begin
 if (select auth.uid()) is null or p_org is null or p_order is null
 or not private.is_organization_member(p_org)
 or not private.can_view_service_order(p_order)
 or not (private.has_effective_organization_permission(p_org,'orders.details.view') or private.has_effective_organization_permission(p_org,'orders.complete'))
 or not private.has_effective_organization_permission(p_org,'orders.section.customer') then
  raise exception 'OS não encontrada ou sem acesso.' using errcode='42501';
 end if;
 select * into o from public.service_orders where id=p_order and organization_id=p_org;
 if not found then raise exception 'OS não encontrada ou sem acesso.' using errcode='42501';end if;
 if private.has_effective_organization_permission(p_org,'orders.quote_contact.override') then return 'allowed';end if;
 if o.completed_at is not null or o.cancelled_at is not null or not exists(select 1 from public.organization_company_settings c where c.organization_id=p_org and c.require_forwarded_quote_before_contact) then return 'allowed';end if;
 if o.return_root_id is not null then
  required:=coalesce(o.return_classification in ('unrelated','not_covered'),false);
 elsif o.service_type_id is not null then
  select quote_workflow_enabled into required from public.service_types where id=o.service_type_id and organization_id=p_org;
  if not found then raise exception 'Tipo de atendimento não encontrado.';end if;
 else required:=false;end if;
 if not coalesce(required,false) then return 'allowed';end if;
 select * into q from public.service_order_quote_proposals where organization_id=p_org and service_order_id=p_order;
 if not found then return 'fill';end if;
 if q.status in ('awaiting_approval','approved','rejected') and exists(select 1 from jsonb_array_elements(q.versions) v where v->>'version'=q.version::text and nullif(v->>'submitted_at','') is not null) then return 'allowed';end if;
 if q.status='renegotiation' or jsonb_array_length(q.versions)>0 then return 'resend';end if;
 if nullif(btrim(q.diagnosis),'') is null or nullif(btrim(q.proposed_solution),'') is null or jsonb_array_length(q.items)=0 then return 'fill';end if;
 return 'forward';
end;$$;
create or replace function public.order_call_quote_gate_v1(p_org uuid,p_order uuid)
returns text language sql stable security invoker set search_path='' as $$
 select private.order_call_quote_gate_v1(p_org,p_order);
$$;
revoke all on function private.order_call_quote_gate_v1(uuid,uuid),public.order_call_quote_gate_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.order_call_quote_gate_v1(uuid,uuid),public.order_call_quote_gate_v1(uuid,uuid) to authenticated;
update public.permissions set description='Permite enviar mensagens e realizar ligações pelos atalhos da OS antes de preencher e encaminhar o orçamento, sem conceder outras permissões de WhatsApp ou PABX.' where key='orders.quote_contact.override';
