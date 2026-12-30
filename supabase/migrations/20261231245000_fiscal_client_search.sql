-- Busca por cliente (nome, razão social, nome fantasia, CPF ou CNPJ) em todas as consultas fiscais.
-- Não destrutiva: colunas novas, um índice e funções de leitura. Nenhum dado existente é alterado.
--
-- Cliente é a parte do documento que não é a própria empresa: destinatário ou tomador nas emitidas,
-- emitente nas recebidas. A busca usa o que está no documento e o cadastro de clientes da empresa, para
-- que o nome fantasia encontre a nota emitida com a razão social (e o contrário).
--
-- Reversão: voltar a Edge Function fiscal-read; recriar public.fiscal_unified_issued_documents com o
-- corpo de 20261218150000; remover as funções fiscal_client_* e fiscal_unified_issued_search. As colunas
-- podem permanecer.

alter table public.fiscal_captured_documents add column party_names text;
alter table public.fiscal_captured_documents add column party_tax_ids text;
alter table public.fiscal_captured_documents add column party_indexed_at timestamptz;
alter table public.fiscal_portal_issued_documents add column party_names text;
alter table public.fiscal_portal_issued_documents add column party_tax_ids text;
create index fiscal_captured_documents_party_backlog_idx on public.fiscal_captured_documents (binding_id)
  where party_indexed_at is null;

create function private.fiscal_fold(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  -- Maiúsculas acentuadas entram na lista para não depender do idioma configurado no banco.
  select pg_catalog.lower(pg_catalog.translate(coalesce(p, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn'));
$$;

create function private.fiscal_digits(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select pg_catalog.regexp_replace(coalesce(p, ''), '\D', '', 'g');
$$;

-- Traduz o termo digitado em padrões. Só números (com ou sem pontuação) procura CPF e CNPJ; o resto
-- procura nome. O cadastro consultado é sempre o da empresa informada.
create function private.fiscal_client_filter(p_org uuid, p_term text)
returns table (name_like text[], name_exact text[], id_exact text[], id_like text[])
language sql stable security invoker set search_path = '' as $$
  with q as (
    select btrim(p_term) ~ '^[0-9][0-9./ -]*$' as numeric,
      private.fiscal_digits(p_term) as digits,
      '%' || replace(replace(replace(private.fiscal_fold(btrim(p_term)), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern
  ), c as (
    select c.full_name, c.legal_name, c.trade_name, private.fiscal_digits(c.document) as doc, private.fiscal_digits(c.cnpj) as cnpj
    from public.customers c, q
    where c.organization_id = p_org and case when q.numeric
      then length(q.digits) in (11, 14) and q.digits in (private.fiscal_digits(c.document), private.fiscal_digits(c.cnpj))
      else private.fiscal_fold(c.full_name) like q.pattern or private.fiscal_fold(c.legal_name) like q.pattern
        or private.fiscal_fold(c.trade_name) like q.pattern end
  )
  select
    case when q.numeric then '{}'::text[] else array[q.pattern] end,
    -- Documento completo também encontra registros antigos que só guardaram o nome.
    coalesce((select array_agg(distinct private.fiscal_fold(n)) from c, unnest(array[c.full_name, c.legal_name, c.trade_name]) n
      where q.numeric and nullif(btrim(n), '') is not null), '{}'),
    coalesce((select array_agg(distinct d) from c, unnest(array[c.doc, c.cnpj]) d
      where not q.numeric and length(d) in (11, 14)), '{}'),
    case when q.numeric then array['%' || q.digits || '%'] else '{}'::text[] end
  from q;
$$;

create function private.fiscal_client_match(p_names text, p_ids text, p_name_like text[], p_name_exact text[],
  p_id_exact text[], p_id_like text[]) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select private.fiscal_fold(p_names) like any (p_name_like)
    or pg_catalog.regexp_split_to_array(btrim(coalesce(p_ids, '')), '\s+') && p_id_exact
    or coalesce(p_ids, '') like any (p_id_like)
    or (btrim(coalesce(p_ids, '')) = '' and pg_catalog.string_to_array(private.fiscal_fold(p_names), E'\n') && p_name_exact);
$$;

revoke all on function private.fiscal_fold(text), private.fiscal_digits(text), private.fiscal_client_filter(uuid, text),
  private.fiscal_client_match(text, text, text[], text[], text[], text[]) from public, anon;
grant execute on function private.fiscal_fold(text), private.fiscal_digits(text), private.fiscal_client_filter(uuid, text),
  private.fiscal_client_match(text, text, text[], text[], text[], text[]) to authenticated, service_role;

-- Notas emitidas: a mesma consulta de 20261218150000, agora com o filtro de cliente antes da paginação.
create function public.fiscal_unified_issued_search(p_org uuid, p_binding uuid, p_account uuid, p_cnpj text, p_type text, p_key text, p_from text, p_to text, p_oldest boolean, p_offset integer, p_limit integer, p_client text)
returns jsonb language sql stable security invoker set search_path = '' as $function$
with client as materialized (
 select * from private.fiscal_client_filter(p_org,p_client) where nullif(btrim(p_client),'') is not null
), ledger as (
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
 and c.document_type='nfse' and c.fiscal_direction='issued' and c.fiscal_key~'^NFSE-[0-9]+$' and c.direction_checked_at is not null
 and c.document_number=l.official_number
 and c.issued_date_key=to_char(l.issue_requested_at at time zone 'America/Sao_Paulo','YYYY-MM-DD')
 and nullif(lower(trim(c.recipient_name)),'')=nullif(lower(trim(l.payload->'commercial'->'customer'->>'name')),'')
 left join public.fiscal_order_drafts d on d.id=l.order_draft_id and d.organization_id=p_org and d.binding_id=p_binding
 left join public.fiscal_standalone_drafts a on a.id=l.standalone_id and a.organization_id=p_org and a.binding_id=p_binding and a.account_id=p_account
 where l.document_type='nfse' and l.access_key~'^[0-9]{50}$' and substring(l.access_key,10,14)=p_cnpj and substring(l.access_key,24,13)=l.official_number
 and c.document_total>0 and c.document_total=case when (d.summary->>'final')~'^[0-9]+$' then (d.summary->>'final')::numeric/100 when a.total_cents is not null then a.total_cents::numeric/100 end
 and not exists(select 1 from public.fiscal_captured_documents x where x.binding_id=p_binding and x.organization_id=p_org and x.account_id=p_account and x.cnpj=p_cnpj and x.document_type='nfse' and x.fiscal_key=l.access_key and x.fiscal_direction in ('issued','both'))
), aliases as (
 select id,capture_id from (select e.*,count(*) over(partition by id) as crm_count,count(*) over(partition by capture_id) as capture_count from evidence e) a
 where crm_count=1 and capture_count=1
), captured as (
 select c.id,c.document_type,coalesce(nullif(m.access_key,''),c.fiscal_key) as fiscal_key,c.issued_at_raw,c.issued_date_key,c.captured_at,c.issuer_name,c.recipient_name,c.fiscal_direction,c.document_number,c.document_total,
 m.id as operation_id,m.state as crm_state, false as crm_only,
 case when m.service_order_id is not null then 'os' when m.sales_order_id is not null then 'sale' when m.standalone_id is not null then 'standalone' end as crm_source,
 concat_ws(E'\n',coalesce(nullif(c.party_names,''),case when c.fiscal_direction='issued' then c.recipient_name else concat_ws(E'\n',c.issuer_name,c.recipient_name) end),m.payload->'commercial'->'customer'->>'name') as party_names,
 concat_ws(' ',c.party_tax_ids,regexp_replace(coalesce(m.payload->'commercial'->'customer'->>'tax_id',''),'\D','','g')) as party_tax_ids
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
 case when l.service_order_id is not null then 'os' when l.sales_order_id is not null then 'sale' else 'standalone' end as crm_source,
 l.payload->'commercial'->'customer'->>'name' as party_names,
 regexp_replace(coalesce(l.payload->'commercial'->'customer'->>'tax_id',''),'\D','','g') as party_tax_ids
 from ledger l
 left join public.fiscal_order_drafts d on d.id=l.order_draft_id and d.organization_id=p_org and d.binding_id=p_binding
 left join public.fiscal_standalone_drafts a on a.id=l.standalone_id and a.organization_id=p_org and a.binding_id=p_binding and a.account_id=p_account
 where not exists(select 1 from captured c where c.operation_id=l.id or c.document_type=l.document_type and nullif(l.access_key,'')=c.fiscal_key)
), base as (
 select * from captured union all select * from crm_only
), portal as (
 select distinct on (coalesce(p.fiscal_key,p.xml_sha256)) p.*
 from public.fiscal_portal_issued_documents p
 join public.fiscal_provider_accounts a on a.id=p_account and a.is_active and a.session_revision=p.session_revision
 join public.fiscal_homologation_issuers i on i.binding_id=p_binding and i.organization_id=p_org and i.account_id=p_account and i.cnpj=p_cnpj
 and i.external_company_id=p.external_company_id and i.session_revision=p.session_revision and i.verified_at is not null
 where p.binding_id=p_binding and p.organization_id=p_org and p.account_id=p_account and p.cnpj=p_cnpj
 and not exists(select 1 from public.fiscal_nfse_production_drafts n where n.binding_id=p_binding and n.organization_id=p_org and n.account_id=p_account and n.cnpj=p_cnpj and n.external_company_id=p.external_company_id and n.remote_id=p.remote_id)
 order by coalesce(p.fiscal_key,p.xml_sha256),(p.state='cancelled') desc,p.checked_at desc,p.id
), portal_evidence as (
 select u.id as base_id,p.id as portal_id,
 case when p.fiscal_key=u.fiscal_key or c.sha256=p.xml_sha256 then 1 else 2 end as priority
 from base u join portal p on u.document_type='nfse'
 left join public.fiscal_captured_documents c on c.id=u.id and c.binding_id=p_binding and c.organization_id=p_org and c.account_id=p_account and c.cnpj=p_cnpj and c.document_type='nfse'
 where p.fiscal_key=u.fiscal_key or c.sha256=p.xml_sha256
 or (u.fiscal_key~'^NFSE-[0-9]+$' and u.document_number=p.official_number and u.issued_date_key=p.issued_date_key
 and nullif(lower(trim(u.recipient_name)),'')=nullif(lower(trim(p.recipient_name)),'') and u.document_total>0 and u.document_total=p.document_total)
), portal_best as (
 select e.* from portal_evidence e
 where not exists(select 1 from portal_evidence x where (x.base_id=e.base_id or x.portal_id=e.portal_id) and x.priority<e.priority)
), portal_matches as (
 select base_id,portal_id from (select e.*,count(*) over(partition by base_id) as bc,count(*) over(partition by portal_id) as pc from portal_best e) q where bc=1 and pc=1
), base_enriched as (
 select u.id,u.document_type,case when u.fiscal_key~'^NFSE-[0-9]+$' then coalesce(p.fiscal_key,u.fiscal_key) else u.fiscal_key end as fiscal_key,
 u.issued_at_raw,u.issued_date_key,u.captured_at,u.issuer_name,u.recipient_name,u.fiscal_direction,u.document_number,u.document_total,
 u.operation_id,u.crm_state,u.crm_only,u.crm_source,p.id as portal_id,p.state as portal_state,false as portal_only,
 concat_ws(E'\n',u.party_names,p.party_names) as party_names,concat_ws(' ',u.party_tax_ids,p.party_tax_ids) as party_tax_ids
 from base u left join portal_matches m on m.base_id=u.id left join portal p on p.id=m.portal_id
), portal_only as (
 select p.id,p.document_type,coalesce(p.fiscal_key,'') as fiscal_key,
 case when p.issued_date_key is not null then to_char(p.issued_date_key::date,'DD/MM/YYYY') end as issued_at_raw,p.issued_date_key,p.created_at as captured_at,
 p.issuer_name,p.recipient_name,'issued'::text as fiscal_direction,p.official_number as document_number,p.document_total,
 null::uuid as operation_id,null::text as crm_state,false as crm_only,null::text as crm_source,p.id as portal_id,p.state as portal_state,true as portal_only,
 coalesce(nullif(p.party_names,''),p.recipient_name) as party_names,p.party_tax_ids
 from portal p where not exists(select 1 from portal_matches m where m.portal_id=p.id)
), filtered as (
 select * from (select * from base_enriched union all select * from portal_only) u
 where (p_type is null or document_type=p_type)
 and (nullif(btrim(p_client),'') is null or exists(select 1 from client f where private.fiscal_client_match(u.party_names,u.party_tax_ids,f.name_like,f.name_exact,f.id_exact,f.id_like)))
 and (p_key is null or strpos(lower(fiscal_key),lower(p_key))>0 or strpos(lower(coalesce(document_number,'')),lower(p_key))>0 or exists(select 1 from public.fiscal_captured_documents original where original.id=u.id and original.organization_id=p_org and original.binding_id=p_binding and original.account_id=p_account and original.cnpj=p_cnpj and strpos(lower(original.fiscal_key),lower(p_key))>0))
 and (p_from is null or issued_date_key>=p_from) and (p_to is null or issued_date_key<=p_to)
), ranked as (
 select f.*,row_number() over(order by case when p_oldest then issued_date_key end asc nulls last,case when not p_oldest then issued_date_key end desc nulls last,
 case when p_oldest then captured_at end asc,case when not p_oldest then captured_at end desc,id) as rn from filtered f
)
select jsonb_build_object('data',coalesce((select jsonb_agg(to_jsonb(r)-'rn'-'party_names'-'party_tax_ids' order by rn) from ranked r where rn>greatest(0,p_offset) and rn<=greatest(0,p_offset)+least(greatest(1,p_limit),100)),'[]'::jsonb),'totalItems',(select count(*) from filtered));
$function$;
revoke all on function public.fiscal_unified_issued_search(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer,text) from public, anon, authenticated;
grant execute on function public.fiscal_unified_issued_search(uuid,uuid,uuid,text,text,text,text,text,boolean,integer,integer,text) to service_role;

-- A assinatura publicada continua existindo e passa a usar a mesma consulta, sem filtro de cliente.
create or replace function public.fiscal_unified_issued_documents(p_org uuid, p_binding uuid, p_account uuid, p_cnpj text, p_type text, p_key text, p_from text, p_to text, p_oldest boolean, p_offset integer, p_limit integer)
returns jsonb language sql stable set search_path = '' as $function$
 select public.fiscal_unified_issued_search(p_org,p_binding,p_account,p_cnpj,p_type,p_key,p_from,p_to,p_oldest,p_offset,p_limit,null);
$function$;

-- Recebidas e outros documentos. Eventos entram pelo documento citado na própria chave.
create function public.fiscal_client_captured(p_org uuid, p_binding uuid, p_account uuid, p_cnpj text, p_term text)
returns setof public.fiscal_captured_documents language sql stable security invoker set search_path = '' as $$
  with f as materialized (select * from private.fiscal_client_filter(p_org, p_term)),
  matched as materialized (
    select c.id, c.document_type, c.fiscal_key
    from public.fiscal_captured_documents c cross join f
    where c.organization_id = p_org and c.binding_id = p_binding and c.account_id = p_account and c.cnpj = p_cnpj
      and private.fiscal_client_match(coalesce(nullif(c.party_names, ''),
          case c.fiscal_direction when 'issued' then c.recipient_name when 'received' then c.issuer_name
            else concat_ws(E'\n', c.issuer_name, c.recipient_name) end),
        c.party_tax_ids, f.name_like, f.name_exact, f.id_exact, f.id_like)
  )
  select d.* from public.fiscal_captured_documents d
  where d.organization_id = p_org and d.binding_id = p_binding and d.account_id = p_account and d.cnpj = p_cnpj
    and (d.id in (select id from matched)
      or d.document_type like 'evento%' and exists (select 1 from matched m
        where m.document_type in ('nfe', 'nfce', 'cte') and m.fiscal_key <> '' and strpos(d.fiscal_key, m.fiscal_key) > 0));
$$;

-- Emissões pendentes de OS e de venda: executadas com o usuário, então a RLS continua valendo.
create function public.fiscal_client_service_orders(p_org uuid, p_term text)
returns setof public.service_orders language sql stable security invoker set search_path = '' as $$
  with f as materialized (select * from private.fiscal_client_filter(p_org, p_term))
  select s.* from public.service_orders s
  join public.customers c on c.id = s.customer_id and c.organization_id = s.organization_id
  cross join f
  where s.organization_id = p_org and s.completed_at is not null
    and private.fiscal_client_match(concat_ws(E'\n', c.full_name, c.legal_name, c.trade_name),
      concat_ws(' ', private.fiscal_digits(c.document), private.fiscal_digits(c.cnpj)),
      f.name_like, f.name_exact, f.id_exact, f.id_like);
$$;

create function public.fiscal_client_sales_orders(p_org uuid, p_term text)
returns setof public.sales_orders language sql stable security invoker set search_path = '' as $$
  with f as materialized (select * from private.fiscal_client_filter(p_org, p_term))
  select s.* from public.sales_orders s
  left join public.customers c on c.id = s.customer_id and c.organization_id = s.organization_id
  cross join f
  where s.organization_id = p_org and s.fulfillment_status = 'delivered'
    and private.fiscal_client_match(concat_ws(E'\n', s.customer_name_snapshot, c.full_name, c.legal_name, c.trade_name),
      concat_ws(' ', private.fiscal_digits(s.customer_document_snapshot), private.fiscal_digits(c.document), private.fiscal_digits(c.cnpj)),
      f.name_like, f.name_exact, f.id_exact, f.id_like);
$$;

create function public.fiscal_client_standalone(p_org uuid, p_term text)
returns setof public.fiscal_standalone_drafts language sql stable security invoker set search_path = '' as $$
  with f as materialized (select * from private.fiscal_client_filter(p_org, p_term))
  select d.* from public.fiscal_standalone_drafts d cross join f
  where d.organization_id = p_org
    and private.fiscal_client_match(d.commercial -> 'customer' ->> 'name',
      private.fiscal_digits(d.commercial -> 'customer' ->> 'tax_id'), f.name_like, f.name_exact, f.id_exact, f.id_like);
$$;

-- NFC-e e CT-e do CRM: no CT-e valem todos os participantes, menos a própria empresa.
create function public.fiscal_client_direct(p_org uuid, p_term text)
returns setof public.fiscal_direct_documents language sql stable security invoker set search_path = '' as $$
  with f as materialized (select * from private.fiscal_client_filter(p_org, p_term))
  select d.* from public.fiscal_direct_documents d cross join f
  cross join lateral (
    select string_agg(p ->> 'name', E'\n') as names, string_agg(private.fiscal_digits(p ->> 'tax_id'), ' ') as ids
    from (select d.commercial -> 'customer' as p
          union all select v from jsonb_each(case when jsonb_typeof(d.commercial -> 'parties') = 'object'
            then d.commercial -> 'parties' else '{}'::jsonb end) e(k, v)) parties
    where jsonb_typeof(p) = 'object' and private.fiscal_digits(p ->> 'tax_id') <> d.cnpj
  ) x
  where d.organization_id = p_org
    and private.fiscal_client_match(x.names, x.ids, f.name_like, f.name_exact, f.id_exact, f.id_like);
$$;

-- "Emissões do CRM".
create function public.fiscal_client_nfse_operations(p_org uuid, p_term text)
returns setof public.fiscal_nfse_production_drafts language sql stable security invoker set search_path = '' as $$
  with f as materialized (select * from private.fiscal_client_filter(p_org, p_term))
  select d.* from public.fiscal_nfse_production_drafts d cross join f
  where d.organization_id = p_org
    and private.fiscal_client_match(d.payload -> 'commercial' -> 'customer' ->> 'name',
      private.fiscal_digits(d.payload -> 'commercial' -> 'customer' ->> 'tax_id'), f.name_like, f.name_exact, f.id_exact, f.id_like);
$$;

create function public.fiscal_client_goods_operations(p_org uuid, p_term text)
returns setof public.fiscal_goods_production_operations language sql stable security invoker set search_path = '' as $$
  with f as materialized (select * from private.fiscal_client_filter(p_org, p_term))
  select d.* from public.fiscal_goods_production_operations d cross join f
  where d.organization_id = p_org
    and private.fiscal_client_match(d.payload -> 'commercial' -> 'customer' ->> 'name',
      private.fiscal_digits(d.payload -> 'commercial' -> 'customer' ->> 'tax_id'), f.name_like, f.name_exact, f.id_exact, f.id_like);
$$;

revoke all on function public.fiscal_client_captured(uuid, uuid, uuid, text, text), public.fiscal_client_service_orders(uuid, text),
  public.fiscal_client_sales_orders(uuid, text), public.fiscal_client_standalone(uuid, text), public.fiscal_client_direct(uuid, text),
  public.fiscal_client_nfse_operations(uuid, text), public.fiscal_client_goods_operations(uuid, text) from public, anon, authenticated;
grant execute on function public.fiscal_client_captured(uuid, uuid, uuid, text, text), public.fiscal_client_standalone(uuid, text),
  public.fiscal_client_direct(uuid, text), public.fiscal_client_nfse_operations(uuid, text),
  public.fiscal_client_goods_operations(uuid, text) to service_role;
grant execute on function public.fiscal_client_service_orders(uuid, text), public.fiscal_client_sales_orders(uuid, text)
  to authenticated, service_role;
