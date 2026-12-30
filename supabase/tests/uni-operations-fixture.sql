-- Disposable database only. Confirmação de despesa do Uni sobre as rotinas reais do Financeiro.
-- Requer -v finance_sql=<saída de scripts/uni/extract-finance-sql.mjs>.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema private;
create table auth.users(id uuid primary key,email text);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table public.organizations(id uuid primary key,slug text,status text,settings jsonb default '{}');
create table public.system_modules(key text primary key,name text,description text,category text,sort_order integer,is_active boolean);
create table public.organization_modules(organization_id uuid references public.organizations(id),module_key text references public.system_modules(key),is_enabled boolean,enabled_at timestamptz,updated_at timestamptz default now(),primary key(organization_id,module_key));
create table public.organization_members(organization_id uuid,user_id uuid,status text,is_owner boolean default false);
create table public.permissions(id uuid primary key default gen_random_uuid(),key text unique,label text,description text,module_name text,sort_order integer);
create table public.roles(id uuid primary key,organization_id uuid,name text);
create table public.role_permissions(role_id uuid,permission_id uuid,primary key(role_id,permission_id));
create table public.service_orders(id uuid primary key,organization_id uuid not null references public.organizations(id));
create function public.fixture_noop() returns trigger language plpgsql as $$begin return new; end$$;
create trigger grant_new_permissions_to_gestors after insert on public.permissions for each row execute function public.fixture_noop();
\ir ../migrations/20261227230000_uni_agent_foundation.sql
\ir ../migrations/20261227230100_uni_conversations_knowledge.sql

-- Permissões do teste: uma linha por empresa, usuário e chave.
create table public.test_grants(org uuid,user_id uuid,key text);
create function private.has_organization_permission(p_org uuid,p_key text) returns boolean language sql stable security definer as
 $$select exists(select 1 from public.test_grants g where g.org=p_org and g.user_id=auth.uid() and g.key=p_key)$$;
create function private.can_access_finance(p_organization_id uuid,p_permission_key text) returns boolean language sql stable security definer as
 $$select private.has_organization_permission(p_organization_id,p_permission_key)$$;
\i :finance_sql
\ir ../migrations/20261228210000_uni_operations.sql
\ir ../migrations/20261229000000_uni_entry_origin.sql

-- A: empresa piloto. B: outra empresa. 11: piloto. 22: sem baixa. 33: outra empresa.
insert into public.organizations values ('00000000-0000-4000-8000-00000000000a','a','active','{}'),('00000000-0000-4000-8000-00000000000b','b','active','{}');
update public.system_modules set is_active=true where key='uni';
insert into public.organization_modules values ('00000000-0000-4000-8000-00000000000a','uni',true,now(),now());
insert into public.test_grants select '00000000-0000-4000-8000-00000000000a',u,k from unnest(array['00000000-0000-4000-8000-000000000011']::uuid[]) u, unnest(array['uni.use','finance.payables.create','finance.settlements.create']) k;
insert into public.test_grants select '00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-000000000022',k from unnest(array['uni.use','finance.payables.create']) k;
insert into public.financial_accounts(id,organization_id,name,account_type) values ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-00000000000a','Banco','bank');
insert into public.financial_categories(id,organization_id,name,nature) values ('00000000-0000-4000-8000-0000000000d1','00000000-0000-4000-8000-00000000000a','Combustíveis','expense'),
 ('00000000-0000-4000-8000-0000000000d2','00000000-0000-4000-8000-00000000000b','Categoria da empresa B','expense');
insert into public.financial_payment_methods(id,organization_id,name,method_type,percentage_fee,fixed_fee,settlement_days,requires_financial_account,creates_future_settlement,is_active)
 values ('00000000-0000-4000-8000-0000000000e1','00000000-0000-4000-8000-00000000000a','Pix','pix',0,0,0,true,false,true);

create function public.test_propose(p_id uuid,p_user uuid,p_amount numeric,p_paid boolean,p_category uuid default '00000000-0000-4000-8000-0000000000d1',p_minutes integer default 10)
returns text language sql as $$
 insert into public.uni_actions(id,organization_id,user_id,kind,summary,expires_at,channel,payload)
 values (p_id,'00000000-0000-4000-8000-00000000000a',p_user,'finance_expense_create','Despesa',now()+make_interval(mins=>p_minutes),'mobile',jsonb_build_object(
  'entry',jsonb_build_object('entry_type','payable','description','Combustível','issue_date','2026-12-28','competence_date','2026-12-28','original_amount',p_amount,
   'installments',jsonb_build_array(jsonb_build_object('installment_number',1,'due_date','2026-12-28','amount',p_amount)),
   'allocations',jsonb_build_array(jsonb_build_object('category_id',p_category,'mode','amount','value',p_amount,'amount',p_amount))),
  'settlement',case when p_paid then jsonb_build_object('payment_method_id','00000000-0000-4000-8000-0000000000e1','financial_account_id','00000000-0000-4000-8000-0000000000c1','occurred_at','2026-12-28T12:00:00-03:00') end))
 returning fingerprint
$$;
create function public.test_confirm(p_id uuid,p_allow boolean default false) returns jsonb language sql as
 $$select public.uni_confirm_expense(p_id,(select fingerprint from public.uni_actions where id=p_id),p_allow)$$;
create function public.test_refused(p_id uuid,p_state text,p_fingerprint text default null) returns void language plpgsql as $$
begin
 begin
  perform public.uni_confirm_expense(p_id,coalesce(p_fingerprint,(select fingerprint from public.uni_actions where id=p_id)),false);
  raise exception 'a confirmação deveria ter sido recusada';
 exception when others then
  if sqlstate<>p_state then raise exception 'esperado %, veio % (%)',p_state,sqlstate,sqlerrm; end if;
 end;
end$$;

do $$
declare
 pilot constant uuid := '00000000-0000-4000-8000-000000000011';
 a1 constant uuid := '00000000-0000-4000-8000-000000000101';
 a2 constant uuid := '00000000-0000-4000-8000-000000000102';
 a3 constant uuid := '00000000-0000-4000-8000-000000000103';
 a4 constant uuid := '00000000-0000-4000-8000-000000000104';
 a5 constant uuid := '00000000-0000-4000-8000-000000000105';
 a6 constant uuid := '00000000-0000-4000-8000-000000000106';
 r jsonb; first_entry text;
begin
 perform public.test_propose(a1,pilot,150.00,true);
 perform set_config('test.uid',pilot::text,true);
 perform public.test_refused(a1,'22023','outro-conteudo');
 r := public.test_confirm(a1);
 first_entry := r->>'entry_id';
 if r->>'status'<>'executed' or first_entry is null then raise exception 'despesa não executada: %',r; end if;
 if (select count(*) from public.financial_entries)<>1 or (select original_amount from public.financial_entries)<>150.00 then raise exception 'lançamento incorreto'; end if;
 if (select origin_type from public.financial_entries)<>'manual' or (select source_details->>'created_via' from public.financial_entries)<>'uni'
  or (select source_details->>'channel' from public.financial_entries)<>'mobile' or (select source_details->>'uni_action_id' from public.financial_entries)<>a1::text
  then raise exception 'origem do Uni não registrada'; end if;
 -- A lista do Financeiro encontra os lançamentos do Uni pela origem, sem perder a busca por 'manual'.
 insert into public.test_grants values ('00000000-0000-4000-8000-00000000000a',pilot,'finance.payables.view');
 if (select count(*) from public.search_financial_entry_page_ids_v4('00000000-0000-4000-8000-00000000000a','payable',p_search=>'pelo Uni'))<>1
  or (select count(*) from public.search_financial_entry_page_ids_v4('00000000-0000-4000-8000-00000000000a','payable',p_search=>'manual'))<>1
  then raise exception 'busca por origem incorreta'; end if;
 if (select settled_amount from public.financial_installments)<>150.00 or (select settled_at from public.financial_installments) is null then raise exception 'baixa não aplicada'; end if;
 if (select count(*) from public.financial_movements where direction='debit' and amount=150.00)<>1 then raise exception 'movimento de saída ausente'; end if;
 if (select count(*) from public.uni_audit where event='expense_created' and actor_id=pilot and metadata->>'channel'='mobile')<>1 then raise exception 'auditoria ausente'; end if;

 r := public.test_confirm(a1);
 if r->>'status'<>'executed' or (r->>'replayed')::boolean is not true or r->>'entry_id'<>first_entry then raise exception 'repetição não é idempotente: %',r; end if;
 if (select count(*) from public.financial_entries)<>1 or (select count(*) from public.financial_movements)<>1 then raise exception 'repetição duplicou'; end if;

 perform public.test_propose(a2,pilot,150.00,true);
 r := public.test_confirm(a2);
 if r->>'status'<>'possible_duplicate' or r->>'entry_id'<>first_entry then raise exception 'duplicidade não apontada: %',r; end if;
 if (select count(*) from public.financial_entries)<>1 or (select status from public.uni_actions where id=a2)<>'pending' then raise exception 'duplicidade gravou'; end if;
 r := public.test_confirm(a2,true);
 if r->>'status'<>'executed' or (select count(*) from public.financial_entries)<>2 then raise exception 'confirmação consciente falhou: %',r; end if;

 -- Sem permissão de baixa: nada é gravado, nem o lançamento.
 perform public.test_propose(a3,'00000000-0000-4000-8000-000000000022',80.00,true);
 perform set_config('test.uid','00000000-0000-4000-8000-000000000022',true);
 perform public.test_refused(a3,'42501');
 if (select count(*) from public.financial_entries)<>2 or (select status from public.uni_actions where id=a3)<>'pending' then raise exception 'falha parcial gravou'; end if;
 -- Outro usuário não confirma a proposta de ninguém.
 perform public.test_refused(a1,'P0002');

 perform set_config('test.uid',pilot::text,true);
 -- Categoria de outra empresa é recusada pela própria rotina do Financeiro.
 perform public.test_propose(a4,pilot,33.00,false,'00000000-0000-4000-8000-0000000000d2');
 perform public.test_refused(a4,'23503');
 if (select count(*) from public.financial_entries)<>2 then raise exception 'isolamento violado'; end if;

 perform public.test_propose(a5,pilot,45.00,false,'00000000-0000-4000-8000-0000000000d1',-1);
 r := public.test_confirm(a5);
 if r->>'status'<>'expired' or (select count(*) from public.financial_entries)<>2 then raise exception 'proposta vencida executou: %',r; end if;

 perform public.test_propose(a6,pilot,45.00,false);
 update public.organization_modules set is_enabled=false where module_key='uni';
 perform public.test_refused(a6,'42501');
 update public.organization_modules set is_enabled=true where module_key='uni';
 begin
  update public.uni_actions set payload=jsonb_set(payload,'{entry,original_amount}','9999') where id=a6;
  raise exception 'a proposta foi alterada';
 exception when others then
  if sqlerrm not like '%não pode ser alterada%' then raise; end if;
 end;
 r := public.test_confirm(a6);
 if r->>'status'<>'executed' or (select count(*) from public.financial_entries)<>3 or (select count(*) from public.financial_settlements)<>2 then raise exception 'lançamento em aberto incorreto: %',r; end if;

 if has_function_privilege('anon','public.uni_confirm_expense(uuid,text,boolean)','execute') or has_function_privilege('service_role','public.uni_confirm_expense(uuid,text,boolean)','execute')
  or not has_function_privilege('authenticated','public.uni_confirm_expense(uuid,text,boolean)','execute') then raise exception 'grants incorretos'; end if;
 if has_table_privilege('authenticated','public.uni_actions','insert') then raise exception 'usuário pode forjar proposta'; end if;

 insert into public.uni_agent_usage(organization_id,user_id,provider,model,price,reserved_usd,status,cost_usd,channel,tools)
 values ('00000000-0000-4000-8000-00000000000a',pilot,'openai','m','{}',0.1,'success',0.02,'mobile','{preparar_despesa}'),
        ('00000000-0000-4000-8000-00000000000a',pilot,'openai','m','{}',0.1,'success',0.01,'crm_web','{preparar_despesa,consultar_estoque}');
 r := public.uni_agent_usage_summary('00000000-0000-4000-8000-00000000000a');
 if jsonb_array_length(r->'by_channel')<>2 or r->'by_tool'->0->>'tool'<>'preparar_despesa' or (r->'by_tool'->0->>'uses')::int<>2 then raise exception 'consumo por canal/ferramenta incorreto: %',r; end if;
 if r->'by_model'->0->>'model'<>'m' or (r->'by_model'->0->>'requests')::int<>2 or (r->'by_model'->0->>'cost_usd')::numeric<>0.03 then raise exception 'consumo por modelo incorreto: %',r; end if;
end$$;
select 'Uni operations fixture passed' as result;
