begin;
create function private.crm_customer_recordings(p_organization_id uuid,p_customer_id uuid,p_page integer,p_page_size integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; lim integer:=greatest(1,least(coalesce(p_page_size,20),50)); offst bigint:=(greatest(coalesce(p_page,1),1)::bigint-1)*lim;
begin
 if auth.uid() is null or not private.pbx_recording_permission(p_organization_id,'pbx.recordings.view') or not private.has_effective_organization_permission(p_organization_id,'customers.view') then raise exception 'Forbidden' using errcode='42501'; end if;
 with numbers as (
 select distinct n.phone from public.customers cu cross join lateral (values(public.customer_whatsapp_canonical_v1(cu.phone)),(public.customer_whatsapp_canonical_v1(cu.whatsapp))) n(phone)
 where cu.id=p_customer_id and cu.organization_id=p_organization_id and n.phone is not null
 and not exists(select 1 from public.customers other where other.organization_id=cu.organization_id and other.id<>cu.id and n.phone in(public.customer_whatsapp_canonical_v1(other.phone),public.customer_whatsapp_canonical_v1(other.whatsapp)))
 ), matched as (
 select r.id,r.call_log_id,r.event_id,r.scope,r.status,r.size_bytes,r.duration_seconds,r.expires_at,c.started_at,c.source,c.destination,
 case when r.scope='inbound' then c.source else c.destination end contact_number,
 ext.display_name extension_name,ext.number extension_number,emp.full_name employee_name
 from public.pbx_call_recordings r join public.pbx_call_logs c on c.id=r.call_log_id and c.organization_id=r.organization_id and c.agent_id=r.agent_id
 left join public.pbx_extensions ext on ext.organization_id=r.organization_id and ext.id=case when r.scope='inbound' then c.destination_extension_id else c.source_extension_id end
 left join public.employees emp on emp.organization_id=r.organization_id and emp.id=ext.employee_id
 where r.organization_id=p_organization_id and r.scope in ('inbound','outbound') and r.status='ready' and r.expires_at>now()
 and public.customer_whatsapp_canonical_v1(case when r.scope='inbound' then c.source else c.destination end) in(select phone from numbers)
 ), paged as(select * from matched order by started_at desc,id limit lim offset offst)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.started_at desc,p.id) from paged p),'[]'::jsonb),'total',(select count(*) from matched)) into result;
 return result;
end $$;
revoke all on function private.crm_customer_recordings(uuid,uuid,integer,integer) from public,anon;
grant execute on function private.crm_customer_recordings(uuid,uuid,integer,integer) to authenticated;
create function public.crm_customer_recordings(p_organization_id uuid,p_customer_id uuid,p_page integer default 1,p_page_size integer default 20)
returns jsonb language sql stable security invoker set search_path='' as $$select private.crm_customer_recordings(p_organization_id,p_customer_id,p_page,p_page_size);$$;
revoke all on function public.crm_customer_recordings(uuid,uuid,integer,integer) from public,anon;
grant execute on function public.crm_customer_recordings(uuid,uuid,integer,integer) to authenticated;
commit;