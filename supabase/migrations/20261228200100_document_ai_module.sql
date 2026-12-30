-- Leitura de documentos com IA deixa de depender do módulo "ai" (Union IA, descontinuada).
--
-- Passa a ter módulo (document_ai) e permissão (document_ai.use) próprios. Ninguém ganha acesso
-- que não tinha: só as empresas com "ai" ligado recebem o módulo, com os mesmos limites, e só quem
-- tinha ai.view nelas recebe document_ai.use. O módulo "ai", a permissão ai.view, o histórico em
-- union_ai_usage e as configurações antigas permanecem.
begin;
set local lock_timeout = '5s';

-- Sem desligar estes dois gatilhos, o insert da permissão e a ativação do módulo dariam aos cargos
-- Gestor permissões que eles não têm. O desligamento é transacional.
do $$begin
 if (select tgenabled from pg_trigger where tgrelid='public.permissions'::regclass and tgname='grant_new_permissions_to_gestors') is distinct from 'O'
  or (select tgenabled from pg_trigger where tgrelid='public.organization_modules'::regclass and tgname='grant_permissions_to_gestors_on_module_activation') is distinct from 'O' then
  raise exception 'Gatilhos de provisionamento dos Gestores ausentes ou fora do estado normal';
 end if;
end$$;
alter table public.permissions disable trigger grant_new_permissions_to_gestors;
alter table public.organization_modules disable trigger grant_permissions_to_gestors_on_module_activation;

insert into public.system_modules(key,name,description,category,sort_order,is_active)
select 'document_ai','Leitura de documentos com IA','Leitura de fotos e PDFs de despesas no Financeiro.',
 coalesce(old.category,'operation'),coalesce(old.sort_order,330)+1,true
from (select 1) one left join public.system_modules old on old.key='ai'
on conflict(key) do nothing;

insert into public.permissions(key,label,description,module_name,sort_order) values
 ('document_ai.use','Ler documentos com IA','Enviar fotos e PDFs de despesas para leitura automática no Financeiro','Leitura de documentos com IA',3360)
on conflict(key) do nothing;

insert into public.organization_modules(organization_id,module_key,is_enabled,settings,enabled_by,enabled_at)
select organization_id,'document_ai',true,settings,enabled_by,now()
from public.organization_modules where module_key='ai' and is_enabled
on conflict(organization_id,module_key) do nothing;

insert into public.role_permissions(role_id,permission_id)
select held.role_id,added.id
from public.role_permissions held
join public.permissions old on old.id=held.permission_id and old.key='ai.view'
join public.roles role_row on role_row.id=held.role_id
join public.organization_modules om on om.organization_id=role_row.organization_id and om.module_key='ai' and om.is_enabled
join public.permissions added on added.key='document_ai.use'
on conflict do nothing;

-- Ajustes individuais, inclusive bloqueios, acompanham a permissão.
insert into public.user_permission_overrides(organization_id,user_id,permission_id,is_allowed)
select held.organization_id,held.user_id,added.id,held.is_allowed
from public.user_permission_overrides held
join public.permissions old on old.id=held.permission_id and old.key='ai.view'
join public.organization_modules om on om.organization_id=held.organization_id and om.module_key='ai' and om.is_enabled
join public.permissions added on added.key='document_ai.use'
on conflict(organization_id,user_id,permission_id) do nothing;

alter table public.organization_modules enable trigger grant_permissions_to_gestors_on_module_activation;
alter table public.permissions enable trigger grant_new_permissions_to_gestors;

-- Mesma reserva de antes (limites, contadores e razão de consumo), com o novo módulo e permissão.
create or replace function public.union_ai_reserve_expense(p_organization_id uuid, p_user_id uuid)
 returns uuid
 language plpgsql
 set search_path to ''
as $function$
declare
 v_id uuid;
 v_budget numeric;
 v_daily integer;
 v_minute integer;
 v_spent numeric;
 v_count integer;
 v_settings jsonb;
begin
 if current_user <> 'service_role' then raise exception 'Acesso restrito' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 28654));
 select om.settings into v_settings from public.organization_modules om
 join public.system_modules sm on sm.key=om.module_key and sm.is_active
 where om.organization_id=p_organization_id and om.module_key='document_ai' and om.is_enabled is true;
 if not found then raise exception 'Leitura de documentos com IA indisponível para esta empresa' using errcode='42501'; end if;
 if not exists (
 select 1 from public.organization_members om
 where om.organization_id=p_organization_id and om.user_id=p_user_id and om.status='active'
 and (
 om.is_owner is true or
 (exists (select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
 where rp.role_id=om.role_id and p.key='document_ai.use')
 and exists (select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
 where rp.role_id=om.role_id and p.key='finance.payables.create'))
 ))
 then raise exception 'Permissão de leitura com IA e criação de contas a pagar necessária' using errcode='42501'; end if;
 v_budget := least(50, greatest(0,coalesce(nullif(v_settings->>'monthly_budget_usd','')::numeric,2)));
 v_daily := least(500, greatest(1,coalesce(nullif(v_settings->>'daily_request_limit','')::integer,40)));
 v_minute := least(30, greatest(1,coalesce(nullif(v_settings->>'per_minute_limit','')::integer,5)));
 select coalesce(sum(case when status='reserved' then reservation_usd else cost_usd end),0)
 into v_spent from public.union_ai_usage where organization_id=p_organization_id
 and created_at >= date_trunc('month',now()) and created_at < date_trunc('month',now())+interval '1 month'
 and status <> 'failed';
 if v_spent + 0.01 > v_budget then raise exception 'Limite mensal da leitura com IA atingido' using errcode='P0001'; end if;
 select count(*) into v_count from public.union_ai_usage where organization_id=p_organization_id and user_id=p_user_id
 and created_at >= date_trunc('day',now()) and status <> 'failed';
 if v_count >= v_daily then raise exception 'Limite diário de IA atingido' using errcode='P0001'; end if;
 select count(*) into v_count from public.union_ai_usage where organization_id=p_organization_id and user_id=p_user_id
 and created_at >= now()-interval '1 minute';
 if v_count >= v_minute then raise exception 'Aguarde antes de enviar novamente' using errcode='P0001'; end if;
 insert into public.union_ai_usage(organization_id,user_id,service_order_id,field_key,action_key,model,reservation_usd)
 values(p_organization_id,p_user_id,null,'expense_document','scan','gpt-6-luna',0.01) returning id into v_id;
 return v_id;
end $function$;

commit;
