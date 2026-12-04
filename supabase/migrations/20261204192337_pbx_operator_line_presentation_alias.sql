-- Public presentation aliases do not change SIP provisioning, DID routing or caller ID.
create table if not exists private.pbx_operator_line_aliases (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 configured_number text not null check (configured_number ~ '^[0-9]{10,13}$'),
 public_number text not null check (public_number ~ '^[0-9]{10,13}$'),
 primary key (organization_id, configured_number)
);
alter table private.pbx_operator_line_aliases enable row level security;
revoke all on table private.pbx_operator_line_aliases from public,anon,authenticated;
insert into private.pbx_operator_line_aliases(organization_id,configured_number,public_number)
select '00000000-0000-4000-8000-000000000001'::uuid,'7931422005','7930220040'
where exists(select 1 from private.pbx_universal_configs c cross join lateral jsonb_array_elements(c.document->'dids') d where c.organization_id='00000000-0000-4000-8000-000000000001' and d->>'number'='7931422005' and d->>'enabled'='true')
on conflict (organization_id,configured_number) do update set public_number=excluded.public_number;

-- The dialer only needs public phone numbers, never SIP account details.
create or replace function private.pbx_operator_line_numbers(p_organization_id uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct coalesce(a.public_number,d->>'number') order by coalesce(a.public_number,d->>'number')),'{}'::text[])
 from private.pbx_universal_configs c
 cross join lateral jsonb_array_elements(c.document->'dids') d
 left join private.pbx_operator_line_aliases a on a.organization_id=c.organization_id and a.configured_number=d->>'number'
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
