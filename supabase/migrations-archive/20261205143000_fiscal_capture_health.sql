-- Only the fiscal edge service can read scheduler telemetry after tenant checks.
create or replace function public.fiscal_capture_health(p_org uuid,p_binding uuid,p_account uuid,p_cnpj text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
 'model',s.document_type,'lastAttempt',s.last_attempt_at,'lastSuccess',s.last_success_at,
 'nextAttempt',s.next_attempt_at,'status',s.last_status,
 'lastImported',(select max(c.captured_at) from public.fiscal_captured_documents c
 where c.organization_id=p_org and c.binding_id=p_binding and c.account_id=p_account and c.cnpj=p_cnpj and c.document_type=s.document_type)
 ) order by s.document_type),'[]'::jsonb)
 from private.fiscal_capture_schedule s
 join public.fiscal_organization_bindings b on b.id=s.binding_id
 where b.id=p_binding and b.organization_id=p_org and b.account_id=p_account and b.cnpj=p_cnpj and b.is_enabled;
$$;
revoke all on function public.fiscal_capture_health(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.fiscal_capture_health(uuid,uuid,uuid,text) to service_role;
