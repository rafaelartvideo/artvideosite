-- Uni: operações que alteram dados (primeira: despesa no Financeiro) e consumo por canal e ferramenta.
-- Aditiva. Não cria permissões, não habilita módulos e não altera as regras do Financeiro:
-- o lançamento e a baixa continuam sendo feitos por save_financial_entry e register_financial_settlement.
begin;
set local lock_timeout = '5s';

alter table public.uni_actions drop constraint uni_actions_kind_check;
alter table public.uni_actions add constraint uni_actions_kind_check
 check(kind in ('order_history_note','knowledge_draft','finance_expense_create'));
alter table public.uni_actions add column channel text not null default 'crm_web'
 constraint uni_actions_channel_check check(channel in ('crm_web','mobile','whatsapp','pbx'));
-- Vínculo da confirmação com empresa, usuário, tipo e dados exatos da operação.
alter table public.uni_actions add column fingerprint text generated always as
 (md5(organization_id::text||':'||user_id::text||':'||kind||':'||payload::text)) stored;

-- Uma proposta não muda depois de criada: corrigir é criar outra e cancelar a anterior.
create function private.uni_actions_immutable() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.organization_id is distinct from old.organization_id or new.user_id is distinct from old.user_id
  or new.kind is distinct from old.kind or new.payload is distinct from old.payload or new.expires_at is distinct from old.expires_at then
  raise exception 'Uma ação proposta pelo Uni não pode ser alterada.';
 end if;
 return new;
end $$;
revoke all on function private.uni_actions_immutable() from public,anon,authenticated;
create trigger uni_actions_immutable before update on public.uni_actions
 for each row execute function private.uni_actions_immutable();

alter table public.uni_agent_usage add column channel text not null default 'crm_web'
 constraint uni_agent_usage_channel_check check(channel in ('crm_web','mobile','whatsapp','pbx'));
alter table public.uni_agent_usage add column tools text[] not null default '{}';

-- Confirmação da despesa. Executa como o próprio usuário (auth.uid), numa única transação:
-- se o lançamento ou a baixa falhar, nada é gravado e a proposta continua pendente.
create function public.uni_confirm_expense(p_action_id uuid,p_fingerprint text,p_allow_duplicate boolean default false)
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
revoke all on function public.uni_confirm_expense(uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.uni_confirm_expense(uuid,text,boolean) to authenticated;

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
  'by_tool',(select coalesce(jsonb_agg(to_jsonb(per_tool)),'[]'::jsonb) from per_tool)) from monthly
$$;
commit;
