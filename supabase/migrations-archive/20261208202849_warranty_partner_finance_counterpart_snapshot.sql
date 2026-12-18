begin;
create or replace function private.snapshot_warranty_default_partner()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_partner public.entities%rowtype;
begin
 if new.origin_type='service_order' and new.entry_type='receivable'
  and new.source_details->>'billing_model'='partner_warranty'
  and new.source_details->>'receivable_status'='pending_details' then
   select e.* into v_partner
   from public.service_orders o join public.service_types st on st.id=o.service_type_id and st.organization_id=o.organization_id
   join public.entities e on e.id=st.default_partner_id and e.organization_id=st.organization_id and e.is_active
   where o.id::text=new.origin_reference and o.organization_id=new.organization_id and 'warranty'=any(e.partner_modalities)
   and exists(select 1 from public.entity_roles r where r.entity_id=e.id and r.role='partner' and r.is_active)
   limit 1;
   new.source_details:=coalesce(new.source_details,'{}'::jsonb)||jsonb_build_object('default_partner_id',v_partner.id);
   if v_partner.id is not null and new.counterpart_entity_id is null then
     new.counterpart_entity_id:=v_partner.id;
     new.counterpart_name_snapshot:=v_partner.name;
     new.counterpart_document_snapshot:=v_partner.document;
   end if;
 end if;
 return new;
end $$;
revoke all on function private.snapshot_warranty_default_partner() from public,anon,authenticated;

-- Backfill only pending, zero-value warranty entries without an assigned payer.
-- A previously recorded non-null default has priority over the current service type.
with eligible as (
 select f.id,f.organization_id,e.id as partner_id,e.name,e.document
 from public.financial_entries f
 join public.service_orders o on o.id::text=f.origin_reference and o.organization_id=f.organization_id
 join public.service_types st on st.id=o.service_type_id and st.organization_id=o.organization_id
 join public.entities e on e.organization_id=f.organization_id
   and e.id=coalesce(private.try_uuid(f.source_details->>'default_partner_id'),st.default_partner_id)
 where f.origin_type='service_order' and f.entry_type='receivable'
   and f.source_details->>'billing_model'='partner_warranty'
   and f.source_details->>'receivable_status'='pending_details'
   and f.original_amount=0 and f.counterpart_entity_id is null
   and f.cancelled_at is null and f.reversed_at is null and f.rejected_at is null
   and e.is_active and 'warranty'=any(e.partner_modalities)
   and exists(select 1 from public.entity_roles er where er.entity_id=e.id and er.role='partner' and er.is_active)
   and not exists(select 1 from public.financial_installments i where i.organization_id=f.organization_id and i.financial_entry_id=f.id)
   and not exists(select 1 from public.financial_settlements s where s.organization_id=f.organization_id and s.financial_entry_id=f.id)
)
update public.financial_entries f set
 counterpart_entity_id=e.partner_id,
 counterpart_name_snapshot=e.name,
 counterpart_document_snapshot=e.document,
 source_details=f.source_details||jsonb_build_object('default_partner_id',e.partner_id)
from eligible e where f.id=e.id and f.organization_id=e.organization_id
  and f.counterpart_entity_id is null and f.original_amount=0
  and f.source_details->>'receivable_status'='pending_details';
commit;