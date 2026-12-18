-- The dialer only needs public phone numbers, never SIP account details.
create or replace function private.pbx_operator_line_numbers(p_organization_id uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct d->>'number' order by d->>'number'),'{}'::text[])
 from private.pbx_universal_configs c
 cross join lateral jsonb_array_elements(c.document->'dids') d
 where c.organization_id=p_organization_id
 and (select auth.uid()) is not null
 and private.pbx_has_permission(p_organization_id,'pbx.view')
 and c.document->>'routing_enabled'='true'
 and d->>'enabled'='true'
 and d->>'number' ~ '^[0-9]{10,13}$'
 and exists(select 1 from jsonb_array_elements(c.document->'connections') x where x->>'id'=d->>'connection_id' and x->>'enabled'='true' and x->>'inbound_enabled'='true');
$$;
revoke all on function private.pbx_operator_line_numbers(uuid) from public,anon,authenticated,service_role;
grant execute on function private.pbx_operator_line_numbers(uuid) to authenticated;
create or replace function public.pbx_operator_line_numbers(p_organization_id uuid)
returns text[] language sql stable security invoker set search_path='' as $$
 select private.pbx_operator_line_numbers(p_organization_id);
$$;
revoke all on function public.pbx_operator_line_numbers(uuid) from public,anon,authenticated,service_role;
grant execute on function public.pbx_operator_line_numbers(uuid) to authenticated;