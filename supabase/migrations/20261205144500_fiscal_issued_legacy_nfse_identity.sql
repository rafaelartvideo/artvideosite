-- Unified issued list, service-role only; caller validates membership, module and binding.
create or replace function public.fiscal_unified_issued_documents(
 p_org uuid,p_binding uuid,p_account uuid,p_cnpj text,p_type text,p_key text,
 p_from text,p_to text,p_oldest boolean,p_offset integer,p_limit integer
) returns jsonb language sql stable security invoker set search_path='' as $$
with ledger as (
 select n.id, 'nfse'::text as document_type,n.official_number,n.access_key,n.state,n.service_order_id,
 n.standalone_id,null::uuid as sales_order_id,n.payload,n.order_draft_id,n.issue_requested_at,n.created_at,n.updated_at
 from public.fiscal_nfse_production_drafts n
 where n.organization_id=p_org and n.binding_id=p_binding and n.account_id=p_account and n.cnpj=p_cnpj
 and n.state in ('authorized','cancelled') and n.remote_id is not null and nullif(n.official_number,'') is not null
 and (nullif(n.protocol,'') is not null or (n.access_key ~ '^[0-9]{50}$' and substring(n.access_key,10,14)=p_cnpj and substring(n.access_key,24,13)=n.official_number))
 union all
 select g.id,'nfe',g.official_number,g.access_key,g.state,g.service_order_id,g.standalone_id,g.sales_order_id,g.payload,g.order_draft_id,g.issue_requested_at,g.created_at,g.updated_at
 from public.fiscal_goods_production_operations g
 where g.organization_id=p_org and g.binding_id=p_binding and g.account_id=p_account and g.cnpj=p_cnpj
 and g.environment=1 and g.model='55' and g.state in ('authorized','cancelled') and g.remote_id is not null
 and nullif(g.official_number,'') is not null and nullif(g.protocol,'') is not null
), evidence as (
 select l.id,c.id as capture_id
 from ledger l
 join public.fiscal_captured_documents c on c.organization_id=p_org and c.binding_id=p_binding and c.account_id=p_account and c.cnpj=p_cnpj
 and c.document_type='nfse' and c.fiscal_direction='issued' and c.fiscal_key~'^NFSE-[0-9]+
 select c.id,c.document_type,coalesce(nullif(m.access_key,''),c.fiscal_key) as fiscal_key,c.issued_at_raw,c.issued_date_key,c.captured_at,c.issuer_name,c.recipient_name,c.fiscal_direction,c.document_number,c.document_total,
 m.id as operation_id,m.state as crm_state, false as crm_only,
 case when m.service_order_id is not null then 'os' when m.sales_order_id is not null then 'sale' when m.standalone_id is not null then 'standalone' end as crm_source
 from public.fiscal_captured_documents c
 left join lateral (select l.* from ledger l where l.document_type=c.document_type and (nullif(l.access_key,'')=c.fiscal_key or exists(select 1 from aliases a where a.id=l.id and a.capture_id=c.id)) order by (nullif(l.access_key,'')=c.fiscal_key) desc,l.updated_at desc,l.id limit 1) m on true
 where c.organization_id=p_org and c.binding_id=p_binding and c.account_id=p_account and c.cnpj=p_cnpj
 and c.fiscal_direction in ('issued','both')
), crm_only as (
 select l.id,l.document_type,coalesce(l.access_key,'') as fiscal_key,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','DD/MM/YYYY') as issued_at_raw,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','YYYY-MM-DD') as issued_date_key,
 coalesce(l.issue_requested_at,l.created_at) as captured_at,null::text as issuer_name,
 l.payload->'commercial'->'customer'->>'name' as recipient_name,
 'issued'::text as fiscal_direction,l.official_number as document_number,
 case when (d.summary->>'final') ~ '^[0-9]+$' then (d.summary->>'final')::numeric/100
 when a.total_cents is not null then a.total_cents::numeric/100 end as document_total,
 l.id as operation_id,l.state as crm_state,true as crm_only,
 case when l.service_order_id is not null then 'os' when l.sales_order_id is not null then 'sale' else 'standalone' end as crm_source
 from ledger l
 left join public.fiscal_order_drafts d on d.id=l.order_draft_id and d.organization_id=p_org and d.binding_id=p_binding
 left join public.fiscal_standalone_drafts a on a.id=l.standalone_id and a.organization_id=p_org and a.binding_id=p_binding and a.account_id=p_account
 where not exists(select 1 from captured c where c.operation_id=l.id or c.document_type=l.document_type and nullif(l.access_key,'')=c.fiscal_key)
), filtered as (
 select * from (select * from captured union all select * from crm_only) u
 where (p_type is null or document_type=p_type)
 and (p_key is null or strpos(lower(fiscal_key),lower(p_key))>0 or strpos(lower(coalesce(document_number,'')),lower(p_key))>0 or exists(select 1 from public.fiscal_captured_documents original where original.id=u.id and original.organization_id=p_org and original.binding_id=p_binding and original.account_id=p_account and original.cnpj=p_cnpj and strpos(lower(original.fiscal_key),lower(p_key))>0))
 and (p_from is null or issued_date_key>=p_from) and (p_to is null or issued_date_key<=p_to)
), ranked as (
 select f.*,row_number() over(order by case when p_oldest then issued_date_key end asc nulls last,case when not p_oldest then issued_date_key end desc nulls last,
 case when p_oldest then captured_at end asc,case when not p_oldest then captured_at end desc,id) as rn from filtered f
)
select jsonb_build_object('data',coalesce((select jsonb_agg(to_jsonb(r)-'rn' order by rn) from ranked r where rn>greatest(0,p_offset) and rn<=greatest(0,p_offset)+least(greatest(1,p_limit),100)),'[]'::jsonb),'totalItems',(select count(*) from filtered));
$$;
revoke all on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) to service_role;
 and c.direction_checked_at is not null
 and c.document_number=l.official_number
 and c.issued_date_key=to_char(l.issue_requested_at at time zone 'America/Sao_Paulo','YYYY-MM-DD')
 and nullif(lower(trim(c.recipient_name)),'')=nullif(lower(trim(l.payload->'commercial'->'customer'->>'name')),'')
 left join public.fiscal_order_drafts d on d.id=l.order_draft_id and d.organization_id=p_org and d.binding_id=p_binding
 left join public.fiscal_standalone_drafts a on a.id=l.standalone_id and a.organization_id=p_org and a.binding_id=p_binding and a.account_id=p_account
 where l.document_type='nfse' and l.access_key~'^[0-9]{50}
 select c.id,c.document_type,coalesce(nullif(m.access_key,''),c.fiscal_key) as fiscal_key,c.issued_at_raw,c.issued_date_key,c.captured_at,c.issuer_name,c.recipient_name,c.fiscal_direction,c.document_number,c.document_total,
 m.id as operation_id,m.state as crm_state, false as crm_only,
 case when m.service_order_id is not null then 'os' when m.sales_order_id is not null then 'sale' when m.standalone_id is not null then 'standalone' end as crm_source
 from public.fiscal_captured_documents c
 left join lateral (select l.* from ledger l where l.document_type=c.document_type and nullif(l.access_key,'')=c.fiscal_key order by l.updated_at desc,l.id limit 1) m on true
 where c.organization_id=p_org and c.binding_id=p_binding and c.account_id=p_account and c.cnpj=p_cnpj
 and c.fiscal_direction in ('issued','both')
), crm_only as (
 select l.id,l.document_type,coalesce(l.access_key,'') as fiscal_key,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','DD/MM/YYYY') as issued_at_raw,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','YYYY-MM-DD') as issued_date_key,
 coalesce(l.issue_requested_at,l.created_at) as captured_at,null::text as issuer_name,
 l.payload->'commercial'->'customer'->>'name' as recipient_name,
 'issued'::text as fiscal_direction,l.official_number as document_number,
 case when (d.summary->>'final') ~ '^[0-9]+$' then (d.summary->>'final')::numeric/100
 when a.total_cents is not null then a.total_cents::numeric/100 end as document_total,
 l.id as operation_id,l.state as crm_state,true as crm_only,
 case when l.service_order_id is not null then 'os' when l.sales_order_id is not null then 'sale' else 'standalone' end as crm_source
 from ledger l
 left join public.fiscal_order_drafts d on d.id=l.order_draft_id and d.organization_id=p_org and d.binding_id=p_binding
 left join public.fiscal_standalone_drafts a on a.id=l.standalone_id and a.organization_id=p_org and a.binding_id=p_binding and a.account_id=p_account
 where not exists(select 1 from captured c where c.document_type=l.document_type and nullif(l.access_key,'')=c.fiscal_key)
), filtered as (
 select * from (select * from captured union all select * from crm_only) u
 where (p_type is null or document_type=p_type)
 and (p_key is null or strpos(lower(fiscal_key),lower(p_key))>0 or strpos(lower(coalesce(document_number,'')),lower(p_key))>0)
 and (p_from is null or issued_date_key>=p_from) and (p_to is null or issued_date_key<=p_to)
), ranked as (
 select f.*,row_number() over(order by case when p_oldest then issued_date_key end asc nulls last,case when not p_oldest then issued_date_key end desc nulls last,
 case when p_oldest then captured_at end asc,case when not p_oldest then captured_at end desc,id) as rn from filtered f
)
select jsonb_build_object('data',coalesce((select jsonb_agg(to_jsonb(r)-'rn' order by rn) from ranked r where rn>greatest(0,p_offset) and rn<=greatest(0,p_offset)+least(greatest(1,p_limit),100)),'[]'::jsonb),'totalItems',(select count(*) from filtered));
$$;
revoke all on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) to service_role;
 and substring(l.access_key,10,14)=p_cnpj and substring(l.access_key,24,13)=l.official_number
 and c.document_total>0 and c.document_total=case when (d.summary->>'final')~'^[0-9]+
 select c.id,c.document_type,coalesce(nullif(m.access_key,''),c.fiscal_key) as fiscal_key,c.issued_at_raw,c.issued_date_key,c.captured_at,c.issuer_name,c.recipient_name,c.fiscal_direction,c.document_number,c.document_total,
 m.id as operation_id,m.state as crm_state, false as crm_only,
 case when m.service_order_id is not null then 'os' when m.sales_order_id is not null then 'sale' when m.standalone_id is not null then 'standalone' end as crm_source
 from public.fiscal_captured_documents c
 left join lateral (select l.* from ledger l where l.document_type=c.document_type and nullif(l.access_key,'')=c.fiscal_key order by l.updated_at desc,l.id limit 1) m on true
 where c.organization_id=p_org and c.binding_id=p_binding and c.account_id=p_account and c.cnpj=p_cnpj
 and c.fiscal_direction in ('issued','both')
), crm_only as (
 select l.id,l.document_type,coalesce(l.access_key,'') as fiscal_key,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','DD/MM/YYYY') as issued_at_raw,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','YYYY-MM-DD') as issued_date_key,
 coalesce(l.issue_requested_at,l.created_at) as captured_at,null::text as issuer_name,
 l.payload->'commercial'->'customer'->>'name' as recipient_name,
 'issued'::text as fiscal_direction,l.official_number as document_number,
 case when (d.summary->>'final') ~ '^[0-9]+$' then (d.summary->>'final')::numeric/100
 when a.total_cents is not null then a.total_cents::numeric/100 end as document_total,
 l.id as operation_id,l.state as crm_state,true as crm_only,
 case when l.service_order_id is not null then 'os' when l.sales_order_id is not null then 'sale' else 'standalone' end as crm_source
 from ledger l
 left join public.fiscal_order_drafts d on d.id=l.order_draft_id and d.organization_id=p_org and d.binding_id=p_binding
 left join public.fiscal_standalone_drafts a on a.id=l.standalone_id and a.organization_id=p_org and a.binding_id=p_binding and a.account_id=p_account
 where not exists(select 1 from captured c where c.document_type=l.document_type and nullif(l.access_key,'')=c.fiscal_key)
), filtered as (
 select * from (select * from captured union all select * from crm_only) u
 where (p_type is null or document_type=p_type)
 and (p_key is null or strpos(lower(fiscal_key),lower(p_key))>0 or strpos(lower(coalesce(document_number,'')),lower(p_key))>0)
 and (p_from is null or issued_date_key>=p_from) and (p_to is null or issued_date_key<=p_to)
), ranked as (
 select f.*,row_number() over(order by case when p_oldest then issued_date_key end asc nulls last,case when not p_oldest then issued_date_key end desc nulls last,
 case when p_oldest then captured_at end asc,case when not p_oldest then captured_at end desc,id) as rn from filtered f
)
select jsonb_build_object('data',coalesce((select jsonb_agg(to_jsonb(r)-'rn' order by rn) from ranked r where rn>greatest(0,p_offset) and rn<=greatest(0,p_offset)+least(greatest(1,p_limit),100)),'[]'::jsonb),'totalItems',(select count(*) from filtered));
$$;
revoke all on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) to service_role;
 then (d.summary->>'final')::numeric/100 when a.total_cents is not null then a.total_cents::numeric/100 end
 and not exists(select 1 from public.fiscal_captured_documents x where x.binding_id=p_binding and x.organization_id=p_org and x.account_id=p_account and x.cnpj=p_cnpj and x.document_type='nfse' and x.fiscal_key=l.access_key and x.fiscal_direction in ('issued','both'))
), aliases as (
 select id,capture_id from (select e.*,count(*) over(partition by id) as crm_count,count(*) over(partition by capture_id) as capture_count from evidence e) a
 where crm_count=1 and capture_count=1
), captured as (
 select c.id,c.document_type,coalesce(nullif(m.access_key,''),c.fiscal_key) as fiscal_key,c.issued_at_raw,c.issued_date_key,c.captured_at,c.issuer_name,c.recipient_name,c.fiscal_direction,c.document_number,c.document_total,
 m.id as operation_id,m.state as crm_state, false as crm_only,
 case when m.service_order_id is not null then 'os' when m.sales_order_id is not null then 'sale' when m.standalone_id is not null then 'standalone' end as crm_source
 from public.fiscal_captured_documents c
 left join lateral (select l.* from ledger l where l.document_type=c.document_type and nullif(l.access_key,'')=c.fiscal_key order by l.updated_at desc,l.id limit 1) m on true
 where c.organization_id=p_org and c.binding_id=p_binding and c.account_id=p_account and c.cnpj=p_cnpj
 and c.fiscal_direction in ('issued','both')
), crm_only as (
 select l.id,l.document_type,coalesce(l.access_key,'') as fiscal_key,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','DD/MM/YYYY') as issued_at_raw,
 to_char(coalesce(l.issue_requested_at,l.created_at) at time zone 'America/Sao_Paulo','YYYY-MM-DD') as issued_date_key,
 coalesce(l.issue_requested_at,l.created_at) as captured_at,null::text as issuer_name,
 l.payload->'commercial'->'customer'->>'name' as recipient_name,
 'issued'::text as fiscal_direction,l.official_number as document_number,
 case when (d.summary->>'final') ~ '^[0-9]+$' then (d.summary->>'final')::numeric/100
 when a.total_cents is not null then a.total_cents::numeric/100 end as document_total,
 l.id as operation_id,l.state as crm_state,true as crm_only,
 case when l.service_order_id is not null then 'os' when l.sales_order_id is not null then 'sale' else 'standalone' end as crm_source
 from ledger l
 left join public.fiscal_order_drafts d on d.id=l.order_draft_id and d.organization_id=p_org and d.binding_id=p_binding
 left join public.fiscal_standalone_drafts a on a.id=l.standalone_id and a.organization_id=p_org and a.binding_id=p_binding and a.account_id=p_account
 where not exists(select 1 from captured c where c.document_type=l.document_type and nullif(l.access_key,'')=c.fiscal_key)
), filtered as (
 select * from (select * from captured union all select * from crm_only) u
 where (p_type is null or document_type=p_type)
 and (p_key is null or strpos(lower(fiscal_key),lower(p_key))>0 or strpos(lower(coalesce(document_number,'')),lower(p_key))>0)
 and (p_from is null or issued_date_key>=p_from) and (p_to is null or issued_date_key<=p_to)
), ranked as (
 select f.*,row_number() over(order by case when p_oldest then issued_date_key end asc nulls last,case when not p_oldest then issued_date_key end desc nulls last,
 case when p_oldest then captured_at end asc,case when not p_oldest then captured_at end desc,id) as rn from filtered f
)
select jsonb_build_object('data',coalesce((select jsonb_agg(to_jsonb(r)-'rn' order by rn) from ranked r where rn>greatest(0,p_offset) and rn<=greatest(0,p_offset)+least(greatest(1,p_limit),100)),'[]'::jsonb),'totalItems',(select count(*) from filtered));
$$;
revoke all on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.fiscal_unified_issued_documents(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer) to service_role;
