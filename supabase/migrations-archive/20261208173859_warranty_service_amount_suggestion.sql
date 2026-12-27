begin;
create function private.warranty_service_amount(p_organization_id uuid,p_entry_id uuid)
returns numeric language sql stable security definer set search_path='' as $$
 select case when o.service_price>0 then round(o.service_price,2) else null end
 from public.financial_entries e
 join public.service_orders o on o.id=private.try_uuid(e.origin_reference) and o.organization_id=e.organization_id
 where auth.uid() is not null
 and private.can_access_finance(p_organization_id,'finance.settlements.create')
 and private.can_view_financial_entry(p_organization_id,p_entry_id)
 and e.organization_id=p_organization_id and e.id=p_entry_id
 and e.entry_type='receivable' and e.origin_type='service_order'
 and e.source_details->>'billing_model'='partner_warranty'
 and e.source_details->>'receivable_status'='pending_details'
 and o.completed_at is not null
$$;
revoke all on function private.warranty_service_amount(uuid,uuid) from public,anon;
grant execute on function private.warranty_service_amount(uuid,uuid) to authenticated;
create function public.get_warranty_service_amount_v1(p_organization_id uuid,p_entry_id uuid)
returns numeric language sql stable security invoker set search_path='' as $$
 select private.warranty_service_amount(p_organization_id,p_entry_id)
$$;
revoke all on function public.get_warranty_service_amount_v1(uuid,uuid) from public,anon;
grant execute on function public.get_warranty_service_amount_v1(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;