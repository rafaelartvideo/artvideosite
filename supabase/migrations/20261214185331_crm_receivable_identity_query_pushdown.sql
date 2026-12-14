begin;
create or replace view public.crm_customer_receivable_entries with (security_invoker=true) as
select f.*,f.counterpart_entity_id resolved_entity_id
from public.financial_entries f
where f.entry_type='receivable' and f.counterpart_entity_id is not null
union all
select f.*,e.id resolved_entity_id
from public.financial_entries f join public.service_orders o on o.organization_id=f.organization_id and f.origin_type='service_order' and f.origin_reference=o.id::text
join public.entities e on e.organization_id=o.organization_id and e.legacy_customer_id=o.customer_id
where f.entry_type='receivable' and f.counterpart_entity_id is null and o.cancelled_at is null
and coalesce(f.source_details->>'payer_type','customer')='customer'
and coalesce(f.source_details->>'billing_model','')<>'partner_warranty'
and length(regexp_replace(coalesce(f.counterpart_document_snapshot,''),'[^0-9]','','g')) in (11,14)
and regexp_replace(f.counterpart_document_snapshot,'[^0-9]','','g')=regexp_replace(coalesce(e.document,''),'[^0-9]','','g')
and exists(select 1 from public.entity_roles er where er.entity_id=e.id and er.role='customer' and er.is_active);
CREATE OR REPLACE FUNCTION public.crm_segment_audience(p_org uuid, p_lifecycle text, p_origin text, p_tag text, p_search text, p_recency text)
 RETURNS TABLE(entity_id uuid, name text, phone text, whatsapp text, lifecycle text, origin text, tags text[], preferred_channel text, last_receipt_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with candidates as materialized (
 select c.* from public.crm_segment_customers c
 where c.organization_id=p_org and (p_lifecycle='all' or c.lifecycle=p_lifecycle) and (p_origin='all' or c.origin=p_origin)
 and (coalesce(p_tag,'')='' or c.tags @> array[p_tag])
 and (coalesce(p_search,'')='' or strpos(lower(c.name),lower(left(p_search,100)))>0)
 and (p_recency='all' or (p_recency in ('recent','followup','reactivation') and private.can_access_finance(p_org,'finance.receivables.view')))
), receipts as (
 select e.resolved_entity_id counterpart_entity_id,max(s.occurred_at) last_at from public.crm_customer_receivable_entries e
 join public.financial_settlements s on s.organization_id=e.organization_id and s.financial_entry_id=e.id
 join candidates c on c.entity_id=e.resolved_entity_id
 where p_recency<>'all' and private.can_access_finance(p_org,'finance.receivables.view') and e.organization_id=p_org
 and e.entry_type='receivable' and e.cancelled_at is null and e.reversed_at is null
 and s.entry_type='receivable' and s.settlement_status='posted' and s.reversed_at is null
 group by e.resolved_entity_id
)
select c.entity_id,c.name,c.phone,c.whatsapp,c.lifecycle,c.origin,c.tags,c.preferred_channel,r.last_at
from candidates c left join receipts r on r.counterpart_entity_id=c.entity_id
where p_recency='all' or (r.last_at is not null and case p_recency
 when 'recent' then (now() at time zone 'America/Maceio')::date-(r.last_at at time zone 'America/Maceio')::date<=90
 when 'followup' then (now() at time zone 'America/Maceio')::date-(r.last_at at time zone 'America/Maceio')::date between 91 and 180
 when 'reactivation' then (now() at time zone 'America/Maceio')::date-(r.last_at at time zone 'America/Maceio')::date>180
 else false end);
$function$;
commit;