-- Habilita o Uni SOMENTE na Artvideo. Não concede permissão a ninguém (ver 20_grant_pilot.sql).
-- Pode ser repetido; repetir reaplica os limites abaixo.
--
-- Atenção: ligar um módulo dispara provision_gestor_on_module_activation, que concede aos cargos
-- "Gestor" e "Gestor Do Sistema" TODAS as permissões elegíveis que faltam, não só as do Uni
-- (inclui financeiro e clientes). Por isso o gatilho é desligado dentro desta transação.
-- Se algo falhar, a transação inteira é desfeita, inclusive o desligamento do gatilho.
begin;
set local lock_timeout = '5s';
alter table public.organization_modules disable trigger grant_permissions_to_gestors_on_module_activation;

do $$
declare org uuid; actor uuid;
begin
 select id into strict org from public.organizations
  where slug='artvideo' and status='active' and settings->>'is_artvideo_tenant'='true';
 select user_id into actor from public.organization_members
  where organization_id=org and is_owner and status='active' limit 1;
 if actor is null then raise exception 'Artvideo sem proprietário ativo'; end if;

 update public.system_modules set is_active=true where key='uni';
 if not found then raise exception 'Aplique antes as migrations do Uni'; end if;

 insert into public.organization_modules(organization_id,module_key,is_enabled,enabled_at)
  values (org,'uni',true,now())
  on conflict (organization_id,module_key) do update set is_enabled=true,enabled_at=now(),updated_at=now();

 -- Limites do piloto: US$ 5 por mês, 20 perguntas e 20 transcrições por pessoa por dia,
 -- 3 por minuto, sem modo avançado e sem pesquisa na web.
 insert into public.uni_agent_entitlements(organization_id,monthly_budget_usd,daily_request_limit,per_minute_limit,allow_advanced,allow_web_search,updated_by)
  values (org,5,20,3,false,false,actor)
  on conflict (organization_id) do update set
   monthly_budget_usd=excluded.monthly_budget_usd,daily_request_limit=excluded.daily_request_limit,
   per_minute_limit=excluded.per_minute_limit,allow_advanced=excluded.allow_advanced,
   allow_web_search=excluded.allow_web_search,updated_by=excluded.updated_by,updated_at=now();
end $$;

alter table public.organization_modules enable trigger grant_permissions_to_gestors_on_module_activation;
commit;
