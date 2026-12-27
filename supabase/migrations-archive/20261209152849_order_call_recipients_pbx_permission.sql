-- Allow PABX operators to choose authorized OS recipients without contact management or WhatsApp permissions.
create or replace function private.order_call_recipients_v1(p_org uuid,p_order uuid)
returns table(name text,phone text,field text)
language plpgsql stable security definer set search_path='' as $$
declare v_customer uuid;
begin
 if (select auth.uid()) is null or p_org is null or p_order is null
 or not private.is_organization_member(p_org)
 or not private.can_view_service_order(p_order)
 or not (private.has_effective_organization_permission(p_org,'orders.details.view') or private.has_effective_organization_permission(p_org,'orders.complete'))
 or not private.has_effective_organization_permission(p_org,'orders.section.customer') then
  raise exception 'OS não encontrada ou sem acesso.' using errcode='42501';
 end if;
 select so.customer_id into v_customer from public.service_orders so where so.id=p_order and so.organization_id=p_org;
 if not found then raise exception 'OS não encontrada ou sem acesso.' using errcode='42501';end if;
 return query
 select coalesce(nullif(c.full_name,''),nullif(c.trade_name,''),nullif(c.legal_name,''),'')::text, v.number::text,v.kind
 from public.customers c cross join lateral (values(c.phone,'phone'::text),(c.whatsapp,'whatsapp'::text)) v(number,kind)
 where c.id=v_customer and c.organization_id=p_org and nullif(btrim(v.number),'') is not null;
 if private.has_effective_organization_permission(p_org,'pbx.view') or private.has_effective_organization_permission(p_org,'registrations.contacts.view') or private.has_effective_organization_permission(p_org,'registrations.contacts.manage') then
  return query select ec.name::text,v.number::text,v.kind
  from public.entities e join public.entity_contacts ec on ec.entity_id=e.id and ec.organization_id=e.organization_id
  cross join lateral (values(ec.phone,'phone'::text),(ec.whatsapp,'whatsapp'::text)) v(number,kind)
  where e.organization_id=p_org and e.legacy_customer_id=v_customer and ec.is_active and nullif(btrim(v.number),'') is not null
  order by ec.is_primary desc,ec.name,ec.id,v.kind;
 end if;
 -- Explicit OS links are visible to PABX and inbox operators for this OS only.
 if private.has_effective_organization_permission(p_org,'pbx.view') or private.has_effective_organization_permission(p_org,'whatsapp.inbox.view') then
  return query select l.contact_name::text,l.contact_phone::text,'linked'::text
  from public.union_whatsapp_order_contacts l where l.organization_id=p_org and l.service_order_id=p_order
  order by l.created_at,l.id;
 end if;
end;$$;
