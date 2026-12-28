-- Uni: identifica a origem dos lançamentos criados pelo assistente, sem mudar a natureza contábil.
-- origin_type continua 'manual'; o canal fica em financial_entries.source_details (created_via, channel, uni_action_id).
-- Aditiva: não altera tabelas, permissões ou registros existentes. Lançamentos anteriores não são remarcados.
-- As três funções partem das versões em produção, com o acréscimo comentado abaixo em cada uma.
begin;
set local lock_timeout = '5s';

-- 1. A confirmação da despesa passa a registrar o canal de criação.
create or replace function public.uni_confirm_expense(p_action_id uuid,p_fingerprint text,p_allow_duplicate boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid := auth.uid();
 v_action public.uni_actions%rowtype;
 v_org uuid;
 v_entry jsonb;
 v_settle jsonb;
 v_entry_id uuid;
 v_installment uuid;
 v_settlement jsonb;
 v_duplicate uuid;
 v_message text;
begin
 if v_user is null then raise exception 'Usuário não autenticado.' using errcode='42501'; end if;
 -- A linha travada serializa cliques e tentativas repetidas da mesma proposta.
 select * into v_action from public.uni_actions a
  where a.id=p_action_id and a.user_id=v_user and a.kind='finance_expense_create' for update;
 if not found then raise exception 'Proposta de despesa não encontrada.' using errcode='P0002'; end if;
 v_org := v_action.organization_id;
 if not exists(select 1 from public.organization_modules om
   join public.system_modules sm on sm.key=om.module_key and sm.is_active
   join public.organizations o on o.id=om.organization_id and o.status='active'
   where om.organization_id=v_org and om.module_key='uni' and om.is_enabled)
  or not coalesce(private.has_organization_permission(v_org,'uni.use'),false) then
  raise exception 'Sem permissão para utilizar o Uni nesta empresa.' using errcode='42501';
 end if;
 -- Repetir a confirmação devolve o mesmo lançamento, sem criar outro.
 if v_action.status='executed' then
  return jsonb_build_object('status','executed','replayed',true,'entry_id',v_action.result->>'entry_id','message',v_action.result->>'message');
 end if;
 if v_action.status<>'pending' then return jsonb_build_object('status',v_action.status); end if;
 if v_action.expires_at<=now() then
  update public.uni_actions set status='expired',decided_at=now() where id=v_action.id;
  return jsonb_build_object('status','expired');
 end if;
 if p_fingerprint is null or v_action.fingerprint is distinct from p_fingerprint then
  raise exception 'Os dados desta despesa não são os que você conferiu. Peça uma nova prévia.' using errcode='22023';
 end if;
 v_entry := v_action.payload->'entry';
 v_settle := v_action.payload->'settlement';
 if v_entry->>'entry_type' is distinct from 'payable' then raise exception 'Proposta inválida.' using errcode='22023'; end if;
 -- Uma empresa por vez, para que duas propostas iguais não passem juntas pela conferência.
 perform pg_advisory_xact_lock(hashtextextended(v_org::text,778322));
 select e.id into v_duplicate from public.financial_entries e
  where e.organization_id=v_org and e.entry_type='payable' and e.cancelled_at is null and e.reversed_at is null and e.rejected_at is null
   and e.original_amount=(v_entry->>'original_amount')::numeric and e.issue_date=(v_entry->>'issue_date')::date
   and (lower(btrim(e.description))=lower(btrim(v_entry->>'description'))
    or exists(select 1 from public.financial_allocations fa where fa.organization_id=v_org and fa.financial_entry_id=e.id and fa.category_id=(v_entry->'allocations'->0->>'category_id')::uuid))
  order by e.created_at desc limit 1;
 if v_duplicate is not null and p_allow_duplicate is not true then
  return jsonb_build_object('status','possible_duplicate','entry_id',v_duplicate);
 end if;
 -- As regras, a permissão financeira e a empresa são conferidas pelas próprias rotinas do Financeiro.
 v_entry_id := public.save_financial_entry(v_org,v_entry);
 -- Canal de criação. A natureza contábil continua em origin_type ('manual'), e o lançamento segue editável como os demais.
 update public.financial_entries set source_details=coalesce(source_details,'{}'::jsonb)
   ||jsonb_build_object('created_via','uni','channel',v_action.channel,'uni_action_id',v_action.id)
  where organization_id=v_org and id=v_entry_id;
 if jsonb_typeof(v_settle)='object' then
  select i.id into v_installment from public.financial_installments i
   where i.organization_id=v_org and i.financial_entry_id=v_entry_id and i.installment_number=1;
  v_settlement := public.register_financial_settlement(v_org,v_entry_id,v_installment,(v_entry->>'original_amount')::numeric,0,0,0,0,
   (v_settle->>'payment_method_id')::uuid,(v_settle->>'financial_account_id')::uuid,(v_settle->>'occurred_at')::timestamptz);
 end if;
 v_message := case when v_settlement is null then 'Despesa lançada em contas a pagar.' else 'Despesa lançada e baixada como paga.' end;
 update public.uni_actions set status='executed',decided_at=now(),
  result=jsonb_build_object('message',v_message,'entry_id',v_entry_id,'settlement_id',v_settlement->>'id') where id=v_action.id;
 insert into public.uni_audit(organization_id,actor_id,event,entity_id,metadata) values(v_org,v_user,'expense_created',v_entry_id,
  jsonb_build_object('action_id',v_action.id,'channel',v_action.channel,'amount',(v_entry->>'original_amount')::numeric,
   'settled',v_settlement is not null,'duplicate_overridden',v_duplicate is not null));
 return jsonb_build_object('status','executed','replayed',false,'entry_id',v_entry_id,'message',v_message);
end $$;

-- 2. O consumo passa a ser detalhado também por modelo e finalidade.
create or replace function public.uni_agent_usage_summary(p_org uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with monthly as (
  select * from public.uni_agent_usage where organization_id=p_org and created_at>=date_trunc('month',now(),'UTC')
 ), per_user as (
  select user_id,count(*) filter(where status='success' and purpose='chat') requests,
   count(*) filter(where status='success' and purpose='transcribe') transcriptions,
   coalesce(sum(cost_usd),0) cost_usd,coalesce(sum(web_calls),0) web_calls
  from monthly group by user_id order by sum(cost_usd) desc limit 100
 ), per_channel as (
  select channel,count(*) filter(where status='success') requests,coalesce(sum(cost_usd),0) cost_usd
  from monthly group by channel order by channel
 ), per_model as (
  select model,purpose,count(*) filter(where status='success') requests,coalesce(sum(cost_usd),0) cost_usd
  from monthly group by model,purpose order by sum(cost_usd) desc,model,purpose limit 30
 ), per_tool as (
  select used.tool,count(*) uses,count(distinct m.user_id) users
  from monthly m cross join lateral unnest(m.tools) as used(tool) group by used.tool order by count(*) desc,used.tool limit 30
 )
 select jsonb_build_object('spent_usd',coalesce(sum(cost_usd),0),
  'reserved_usd',coalesce(sum(reserved_usd) filter(where status='reserved'),0),
  'unconfirmed_usd',coalesce(sum(cost_usd) filter(where status='unconfirmed'),0),
  'requests',count(*) filter(where status='success' and purpose='chat'),
  'transcriptions',count(*) filter(where status='success' and purpose='transcribe'),
  'index_jobs',count(*) filter(where status='success' and purpose='index'),
  'input_tokens',coalesce(sum(input_tokens),0),
  'output_tokens',coalesce(sum(output_tokens),0),
  'web_calls',coalesce(sum(web_calls),0),
  'embedding_tokens',coalesce(sum(embedding_tokens),0),
  'by_user',(select coalesce(jsonb_agg(to_jsonb(per_user)),'[]'::jsonb) from per_user),
  'by_channel',(select coalesce(jsonb_agg(to_jsonb(per_channel)),'[]'::jsonb) from per_channel),
  'by_model',(select coalesce(jsonb_agg(to_jsonb(per_model)),'[]'::jsonb) from per_model),
  'by_tool',(select coalesce(jsonb_agg(to_jsonb(per_tool)),'[]'::jsonb) from per_tool)) from monthly
$$;

-- 3. A busca por origem das listas do Financeiro passa a reconhecer 'pelo Uni'.
CREATE OR REPLACE FUNCTION public.search_financial_entry_page_ids_v4(p_organization_id uuid, p_entry_type text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10, p_search text DEFAULT ''::text, p_approval_status text DEFAULT 'all'::text, p_name text DEFAULT ''::text, p_document text DEFAULT ''::text, p_os text DEFAULT ''::text, p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_operational_status text DEFAULT 'all'::text, p_sort text DEFAULT 'newest'::text, p_created_by uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, total_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with access_context as materialized (
    select
      (select auth.uid()) as user_id,
      case
        when p_entry_type = 'receivable'
          then private.can_access_finance(p_organization_id, 'finance.receivables.view')
        when p_entry_type = 'payable'
          then private.can_access_finance(p_organization_id, 'finance.payables.view')
        else false
      end as can_view
  ),
  search_values as materialized (
    select lower(trim(coalesce(p_search, ''))) as needle
  ),
  filtered as (
    select
      entry.id,
      entry.issue_date,
      entry.created_at
    from public.financial_entries entry
    cross join access_context access
    cross join search_values search
    where access.user_id is not null
      and access.can_view
      and entry.organization_id = p_organization_id
      and entry.entry_type = p_entry_type
      and coalesce(entry.source_details->>'financial_cancellation_kind','') not in ('void','reversal')
      and (p_created_by is null or entry.created_by = p_created_by)
      and (nullif(trim(coalesce(p_name,'')),'') is null or lower(coalesce(entry.counterpart_name_snapshot,'')) like '%' || lower(trim(p_name)) || '%')
      and (nullif(trim(coalesce(p_document,'')),'') is null or regexp_replace(coalesce(entry.counterpart_document_snapshot,''),'[^0-9]','','g') like '%' || regexp_replace(p_document,'[^0-9]','','g') || '%')
      and (nullif(trim(coalesce(p_os,'')),'') is null or (entry.origin_type='service_order'
        and (coalesce(entry.source_details->>'os_number','') ilike '%'||trim(p_os)||'%' or coalesce(entry.origin_reference,'') ilike '%'||trim(p_os)||'%')))
      and (p_date_from is null or case when p_entry_type='receivable'
        then entry.created_at >= (p_date_from::timestamp at time zone 'America/Maceio')
        else exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date >= p_date_from) end)
      and (p_date_to is null or case when p_entry_type='receivable'
        then entry.created_at < ((p_date_to+1)::timestamp at time zone 'America/Maceio')
        else exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date <= p_date_to) end)
      and (coalesce(p_operational_status,'all')='all' or entry.approval_status not in ('cancelled','reversed'))
      and (coalesce(p_operational_status,'all')='all'
        or (p_operational_status='settled'
          and not (entry.source_details->>'billing_model'='partner_warranty'
            and entry.source_details->>'receivable_status'='pending_details')
          and not exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.settled_amount<i.original_amount))
        or (p_operational_status='pending' and (
          exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.settled_amount<i.original_amount)
          or (entry.source_details->>'billing_model'='partner_warranty'
            and entry.source_details->>'receivable_status'='pending_details')))
      )
      and (
        coalesce(p_approval_status, 'all') = 'all'
        or entry.approval_status = p_approval_status
      )
      and (
        search.needle = ''
        or lower(coalesce(entry.description, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.counterpart_name_snapshot, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.counterpart_document_snapshot, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.origin_reference, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'os_number', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'inventory_item_name', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'inventory_item_sku', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'document_reference', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'purchase_reference', '')) like '%' || search.needle || '%'
        or lower(
          case
            when entry.origin_type = 'manual' and entry.source_details->>'created_via' = 'uni' then 'manual · criado pelo uni'
            when entry.origin_type = 'manual' then 'manual'
            when entry.origin_type = 'service_order'
              and nullif(trim(coalesce(entry.source_details->>'os_number', '')), '') is not null
              then 'os #' || (entry.source_details->>'os_number')
            when entry.origin_type = 'service_order' then 'ordem de serviço'
            when entry.origin_type = 'inventory_purchase' then 'compra de estoque'
            when entry.origin_type = 'recurring' then 'recorrência'
            else 'outra origem'
          end
        ) like '%' || search.needle || '%'
      )
  ),
  ranked as (
    select filtered.*, count(*) over () as total_count
    from filtered
  )
  select ranked.id, ranked.total_count
  from ranked
  order by
    case when p_sort = 'oldest' and p_entry_type <> 'receivable' then ranked.issue_date end asc nulls last,
    case when p_sort = 'oldest' then ranked.created_at end asc nulls last,
    case when p_sort <> 'oldest' and p_entry_type <> 'receivable' then ranked.issue_date end desc nulls last,
    case when p_sort <> 'oldest' then ranked.created_at end desc nulls last,
    ranked.id
  limit greatest(1, least(p_page_size, 100))
  offset ((greatest(1, p_page) - 1) * greatest(1, least(p_page_size, 100)));
$function$;
commit;
