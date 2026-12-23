-- Provisionamento automático de centrais PABX (multiempresa, preparado para várias VPS).
--
-- Princípios:
--  * Nenhuma tabela nova é acessível diretamente por anon/authenticated. A interface
--    usa apenas RPCs SECURITY DEFINER que validam o chamador no banco.
--  * O provisionador da VPS fala somente com a Edge Function `union-pbx-provisioner`
--    (service_role), que verifica a assinatura Ed25519 e a sequência antes de qualquer RPC.
--  * Operações são um conjunto fechado (check constraints). Nada aqui executa SQL ou comando livre.
--  * Centrais e agentes já existentes (inclusive Artvideo e o perfil legado da Union) são
--    ADOTADOS sem tocar em chaves, credenciais ou estado: apenas ganham um registro de central.

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------
create table public.pbx_vps_hosts (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(btrim(name)) between 2 and 80),
 enabled boolean not null default true,
 public_key text check (public_key is null or public_key ~ '^[A-Za-z0-9+/]{43}=$'),
 next_public_key text check (next_public_key is null or next_public_key ~ '^[A-Za-z0-9+/]{43}=$'),
 last_sequence bigint not null default 0 check (last_sequence >= 0),
 last_seen_at timestamptz,
 agent_version text check (agent_version is null or char_length(agent_version) <= 40),
 asterisk_version text check (asterisk_version is null or char_length(asterisk_version) <= 80),
 metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics)='object' and pg_column_size(metrics) <= 4096),
 metrics_at timestamptz,
 observed jsonb not null default '[]'::jsonb check (jsonb_typeof(observed)='array' and pg_column_size(observed) <= 65536),
 observed_at timestamptz,
 desired_hash text check (desired_hash is null or char_length(desired_hash) <= 64),
 max_centrals integer not null default 30 check (max_centrals between 1 and 500),
 created_by uuid,
 created_at timestamptz not null default now(),
 revoked_at timestamptz,
 unique (name)
);

create table public.pbx_vps_enrollments (
 id uuid primary key default gen_random_uuid(),
 vps_id uuid not null references public.pbx_vps_hosts(id) on delete cascade,
 token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz not null,
 used_at timestamptz,
 created_by uuid,
 created_at timestamptz not null default now()
);

create table public.pbx_centrals (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 vps_id uuid references public.pbx_vps_hosts(id),
 agent_id uuid references public.pbx_agents(id),
 status text not null check (status in ('pending','provisioning','active','failed','suspended','revoked')),
 source text not null default 'provisioned' check (source in ('provisioned','adopted')),
 -- Depois de uma revogação, nova ativação exige chave nova (a antiga pode estar comprometida).
 fresh_key_required boolean not null default false,
 last_error text check (last_error is null or char_length(last_error) <= 240),
 observed_service text not null default 'unknown' check (observed_service in ('active','inactive','missing','unknown')),
 observed_at timestamptz,
 setup_completed_at timestamptz,
 activated_at timestamptz,
 requested_by uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index pbx_centrals_vps_idx on public.pbx_centrals (vps_id);

create table public.pbx_provisioning_jobs (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 vps_id uuid not null references public.pbx_vps_hosts(id),
 kind text not null check (kind in ('provision','restart','validate','suspend','resume','revoke','rotate_key','update_agent')),
 status text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled')),
 attempt integer not null default 0 check (attempt >= 0),
 max_attempts integer not null default 3 check (max_attempts between 1 and 5),
 next_attempt_at timestamptz not null default now(),
 claimed_at timestamptz,
 lease_expires_at timestamptz,
 finished_at timestamptz,
 idempotency_key text not null check (char_length(idempotency_key) between 8 and 80),
 params jsonb not null default '{}'::jsonb check (jsonb_typeof(params)='object' and pg_column_size(params) <= 1024),
 requested_by uuid,
 error text check (error is null or char_length(error) <= 240),
 created_at timestamptz not null default now(),
 unique (organization_id, idempotency_key)
);
-- Controle de concorrência: no máximo uma operação ativa por empresa.
create unique index pbx_provisioning_one_active_per_org on public.pbx_provisioning_jobs (organization_id) where status in ('queued','running');
create index pbx_provisioning_claim_idx on public.pbx_provisioning_jobs (vps_id, next_attempt_at) where status in ('queued','running');
create index pbx_provisioning_history_idx on public.pbx_provisioning_jobs (organization_id, created_at desc);

create table public.pbx_provisioning_steps (
 job_id uuid not null references public.pbx_provisioning_jobs(id) on delete cascade,
 step_key text not null check (step_key in ('prepare','profile','secure_channel','services','validate','activated','run')),
 position smallint not null check (position between 1 and 10),
 status text not null default 'pending' check (status in ('pending','running','done','failed','skipped')),
 detail text check (detail is null or char_length(detail) <= 240),
 attempt integer not null default 0,
 started_at timestamptz,
 finished_at timestamptz,
 primary key (job_id, step_key)
);

create table public.pbx_provisioning_audit (
 id bigint generated always as identity primary key,
 created_at timestamptz not null default now(),
 actor_kind text not null check (actor_kind in ('user','vps','system')),
 actor_user_id uuid,
 vps_id uuid,
 organization_id uuid,
 job_id uuid,
 action text not null check (char_length(action) between 3 and 60),
 detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail)='object' and pg_column_size(detail) <= 2048)
);
create index pbx_provisioning_audit_org_idx on public.pbx_provisioning_audit (organization_id, created_at desc);

-- Trilha de auditoria imutável: nem service_role altera ou apaga linhas.
create function private.pbx_provisioning_audit_immutable() returns trigger
language plpgsql set search_path='' as $$
begin
 raise exception 'Auditoria do provisionamento PABX e imutavel.' using errcode='42501';
end;
$$;
create trigger pbx_provisioning_audit_no_change before update or delete on public.pbx_provisioning_audit
 for each row execute function private.pbx_provisioning_audit_immutable();
create trigger pbx_provisioning_audit_no_truncate before truncate on public.pbx_provisioning_audit
 for each statement execute function private.pbx_provisioning_audit_immutable();

-- Rotação escalonada da chave do agente de cada empresa: a chave nova é aceita pela
-- ponte até a primeira assinatura válida, quando é promovida atomicamente.
alter table public.pbx_agents add column next_public_key text
 check (next_public_key is null or next_public_key ~ '^[A-Za-z0-9+/]{43}=$');

alter table public.pbx_vps_hosts enable row level security;
alter table public.pbx_vps_enrollments enable row level security;
alter table public.pbx_centrals enable row level security;
alter table public.pbx_provisioning_jobs enable row level security;
alter table public.pbx_provisioning_steps enable row level security;
alter table public.pbx_provisioning_audit enable row level security;
revoke all on public.pbx_vps_hosts, public.pbx_vps_enrollments, public.pbx_centrals,
 public.pbx_provisioning_jobs, public.pbx_provisioning_steps, public.pbx_provisioning_audit
 from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.pbx_vps_hosts, public.pbx_vps_enrollments, public.pbx_centrals,
 public.pbx_provisioning_jobs, public.pbx_provisioning_steps to service_role;
grant select, insert on public.pbx_provisioning_audit to service_role;
grant usage on sequence public.pbx_provisioning_audit_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- Helpers internos
-- ---------------------------------------------------------------------------
create function private.pbx_audit(p_kind text,p_actor uuid,p_vps uuid,p_org uuid,p_job uuid,p_action text,p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path='' as $$
 insert into public.pbx_provisioning_audit(actor_kind,actor_user_id,vps_id,organization_id,job_id,action,detail)
 values(p_kind,p_actor,p_vps,p_org,p_job,p_action,coalesce(p_detail,'{}'::jsonb));
$$;

-- Mensagens exibidas ao usuário nunca carregam segredos: só texto curto e sem quebras de linha.
create function private.pbx_safe_text(p_text text) returns text
language sql immutable set search_path='' as $$
 select nullif(left(regexp_replace(coalesce(p_text,''),'[[:cntrl:]]+',' ','g'),240),'');
$$;

create function private.pbx_steps_for(p_kind text) returns text[]
language sql immutable set search_path='' as $$
 select case when p_kind='provision' then array['prepare','profile','secure_channel','services','validate','activated']
  else array['run','validate'] end;
$$;

create function private.pbx_enqueue_job(p_org uuid,p_vps uuid,p_kind text,p_key text,p_actor uuid,p_params jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_keys text[]; v_i integer;
begin
 -- Idempotência: a mesma chave devolve o mesmo job, sem duplicar nada.
 select id into v_id from public.pbx_provisioning_jobs where organization_id=p_org and idempotency_key=p_key;
 if found then return v_id; end if;
 insert into public.pbx_provisioning_jobs(organization_id,vps_id,kind,idempotency_key,requested_by,params)
 values(p_org,p_vps,p_kind,p_key,p_actor,coalesce(p_params,'{}'::jsonb)) returning id into v_id;
 v_keys:=private.pbx_steps_for(p_kind);
 for v_i in 1..array_length(v_keys,1) loop
  insert into public.pbx_provisioning_steps(job_id,step_key,position) values(v_id,v_keys[v_i],v_i);
 end loop;
 return v_id;
end;
$$;

create function private.pbx_is_platform_admin() returns boolean
language sql stable security definer set search_path='' as $$
 select (select auth.uid()) is not null and exists(
  select 1 from public.organization_members m
  where m.user_id=(select auth.uid()) and m.status='active'
   and private.is_platform_organization(m.organization_id)
   and private.has_effective_organization_permission(m.organization_id,'platform.management.manage'));
$$;

create function private.pbx_central_display_status(p_status text,p_agent_fresh boolean,p_observed text,p_desired_active boolean)
returns text language sql immutable set search_path='' as $$
 select case
  when p_status is null then 'not_activated'
  when p_status='pending' then 'pending'
  when p_status='provisioning' then 'provisioning'
  when p_status='failed' then 'failed'
  when p_status='suspended' then 'suspended'
  when p_status='revoked' then 'not_activated'
  when p_status='active' and (not coalesce(p_agent_fresh,false) or p_observed in ('inactive','missing')) then 'disconnected'
  else 'active' end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs do CRM (somente administrador geral da plataforma)
-- ---------------------------------------------------------------------------
create function public.pbx_vps_register(p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_token text; v_name text:=btrim(coalesce(p_name,''));
begin
 if not private.pbx_is_platform_admin() then raise exception 'Sem permissao para administrar a infraestrutura PABX.' using errcode='42501'; end if;
 if char_length(v_name) not between 2 and 80 then raise exception 'Nome de VPS invalido.' using errcode='23514'; end if;
 select id into v_id from public.pbx_vps_hosts where name=v_name;
 if found then
  if exists(select 1 from public.pbx_vps_hosts where id=v_id and public_key is not null) then
   raise exception 'Esta VPS ja esta registrada. Use a renovacao do token de instalacao.' using errcode='23505';
  end if;
 else
  insert into public.pbx_vps_hosts(name,created_by) values(v_name,(select auth.uid())) returning id into v_id;
 end if;
 return public.pbx_vps_new_enrollment(v_id);
end;
$$;

create function public.pbx_vps_new_enrollment(p_vps_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_token text; v_exp timestamptz:=now()+interval '30 minutes';
begin
 if not private.pbx_is_platform_admin() then raise exception 'Sem permissao para administrar a infraestrutura PABX.' using errcode='42501'; end if;
 if not exists(select 1 from public.pbx_vps_hosts where id=p_vps_id and revoked_at is null) then
  raise exception 'VPS inexistente ou revogada.' using errcode='P0002';
 end if;
 -- Um token por vez: os anteriores ainda nao usados deixam de valer.
 update public.pbx_vps_enrollments set expires_at=now() where vps_id=p_vps_id and used_at is null and expires_at>now();
 v_token:='uwpv1_'||replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into public.pbx_vps_enrollments(vps_id,token_hash,expires_at,created_by)
 values(p_vps_id,encode(sha256(convert_to(v_token,'UTF8')),'hex'),v_exp,(select auth.uid()));
 perform private.pbx_audit('user',(select auth.uid()),p_vps_id,null,null,'vps_enrollment_issued',jsonb_build_object('expires_at',v_exp));
 return jsonb_build_object('vps_id',p_vps_id,'enrollment_token',v_token,'expires_at',v_exp);
end;
$$;

create function public.pbx_vps_set_enabled(p_vps_id uuid,p_enabled boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not private.pbx_is_platform_admin() then raise exception 'Sem permissao para administrar a infraestrutura PABX.' using errcode='42501'; end if;
 update public.pbx_vps_hosts set enabled=p_enabled where id=p_vps_id and revoked_at is null;
 if not found then return false; end if;
 perform private.pbx_audit('user',(select auth.uid()),p_vps_id,null,null,case when p_enabled then 'vps_enabled' else 'vps_paused' end);
 return true;
end;
$$;

-- Revoga a identidade criptográfica da VPS. Centrais já instaladas continuam atendendo
-- chamadas; o que cessa é a capacidade de receber novas ordens de provisionamento.
create function public.pbx_vps_revoke(p_vps_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not private.pbx_is_platform_admin() then raise exception 'Sem permissao para administrar a infraestrutura PABX.' using errcode='42501'; end if;
 update public.pbx_vps_hosts set enabled=false,revoked_at=now(),public_key=null,next_public_key=null where id=p_vps_id and revoked_at is null;
 if not found then return false; end if;
 update public.pbx_vps_enrollments set expires_at=now() where vps_id=p_vps_id and used_at is null;
 update public.pbx_provisioning_jobs set status='cancelled',finished_at=now(),error='VPS revogada.' where vps_id=p_vps_id and status='queued';
 perform private.pbx_audit('user',(select auth.uid()),p_vps_id,null,null,'vps_revoked');
 return true;
end;
$$;

-- Escolhe a VPS com capacidade e comunicação recente. Preparado para várias VPS.
create function private.pbx_pick_vps() returns uuid
language sql stable security definer set search_path='' as $$
 select h.id from public.pbx_vps_hosts h
 where h.enabled and h.revoked_at is null and h.public_key is not null
  and h.last_seen_at > now()-interval '5 minutes'
  and (select count(*) from public.pbx_centrals c where c.vps_id=h.id and c.status<>'suspended') < h.max_centrals
 order by (select count(*) from public.pbx_centrals c where c.vps_id=h.id), h.created_at
 limit 1;
$$;

create function public.pbx_central_request(p_organization_id uuid,p_kind text,p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 c public.pbx_centrals%rowtype; v_vps uuid; v_job uuid; v_active public.pbx_provisioning_jobs%rowtype;
 v_key text; v_params jsonb:='{}'::jsonb; v_org_ok boolean; v_has boolean; v_done public.pbx_provisioning_jobs%rowtype;
begin
 if not private.pbx_is_platform_admin() then raise exception 'Sem permissao para administrar a central PABX.' using errcode='42501'; end if;
 if p_kind not in ('provision','restart','validate','suspend','resume','revoke','rotate_key','update_agent') then
  raise exception 'Operacao desconhecida.' using errcode='22023';
 end if;
 if not exists(select 1 from public.organizations where id=p_organization_id) then raise exception 'Empresa inexistente.' using errcode='P0002'; end if;
 -- Serializa pedidos concorrentes da mesma empresa.
 perform pg_advisory_xact_lock(hashtextextended('pbx-central:'||p_organization_id::text,0));
 v_key:=coalesce(nullif(btrim(p_idempotency_key),''),gen_random_uuid()::text);
 if char_length(v_key) not between 8 and 80 then raise exception 'Chave de idempotencia invalida.' using errcode='22023'; end if;
 select * into v_active from public.pbx_provisioning_jobs where organization_id=p_organization_id and status in ('queued','running');
 if found then
  -- Pedido repetido da mesma operacao: devolve o job em andamento, sem duplicar.
  if v_active.kind=p_kind or v_active.idempotency_key=v_key then
   return jsonb_build_object('job_id',v_active.id,'reused',true);
  end if;
  raise exception 'Ja existe uma operacao em andamento para esta central.' using errcode='55P03';
 end if;
 -- Mesma chave de idempotência de uma operação já concluída: devolve o resultado, sem alterar estado.
 select * into v_done from public.pbx_provisioning_jobs where organization_id=p_organization_id and idempotency_key=v_key;
 if found then return jsonb_build_object('job_id',v_done.id,'reused',true); end if;
 select * into c from public.pbx_centrals where organization_id=p_organization_id;
 v_has:=found;
 v_org_ok:=private.pbx_org_enabled(p_organization_id);

 if p_kind='provision' then
  if private.is_platform_organization(p_organization_id) then raise exception 'A central da plataforma usa o perfil legado e nao e provisionada automaticamente.' using errcode='55000'; end if;
  if not v_org_ok then raise exception 'Libere o modulo PABX da empresa antes de ativar a central.' using errcode='55000'; end if;
  if v_has and c.status='active' then return jsonb_build_object('job_id',null,'already_active',true); end if;
  if v_has and c.status='suspended' then raise exception 'Central suspensa. Reative-a em vez de ativar novamente.' using errcode='55000'; end if;
  v_vps:=coalesce(c.vps_id,private.pbx_pick_vps());
  if v_vps is null then raise exception 'Nenhuma VPS disponivel para provisionamento. Verifique a infraestrutura.' using errcode='55000'; end if;
  if v_has and c.fresh_key_required then v_params:=jsonb_build_object('fresh_key',true); end if;
  insert into public.pbx_centrals(organization_id,vps_id,status,requested_by) values(p_organization_id,v_vps,'pending',(select auth.uid()))
  on conflict (organization_id) do update set status='pending',vps_id=excluded.vps_id,last_error=null,requested_by=excluded.requested_by,updated_at=now();
 else
  if not v_has or c.vps_id is null then raise exception 'Central ainda nao ativada.' using errcode='55000'; end if;
  v_vps:=c.vps_id;
  -- A central da plataforma usa o agente legado: so a validacao de leitura e permitida por este fluxo.
  if private.is_platform_organization(p_organization_id) and p_kind<>'validate' then
   raise exception 'A central da plataforma usa o perfil legado; use a recuperacao tecnica.' using errcode='55000';
  end if;
  if p_kind in ('restart','validate','update_agent','rotate_key') and c.status<>'active' then raise exception 'A central precisa estar ativa.' using errcode='55000'; end if;
  if p_kind='suspend' and c.status<>'active' then raise exception 'Somente uma central ativa pode ser suspensa.' using errcode='55000'; end if;
  if p_kind='resume' and c.status<>'suspended' then raise exception 'A central nao esta suspensa.' using errcode='55000'; end if;
  if p_kind='resume' and not v_org_ok then raise exception 'O modulo PABX da empresa esta indisponivel.' using errcode='55000'; end if;
  if p_kind='revoke' and c.agent_id is null then raise exception 'Nao ha autorizacao para revogar.' using errcode='55000'; end if;
  -- Centrais adotadas (Artvideo, Union) nao sao reprovisionadas nem rotacionadas por este fluxo.
  if c.source='adopted' and p_kind in ('rotate_key','revoke') then
   raise exception 'Perfis existentes sao gerenciados manualmente; use a recuperacao tecnica.' using errcode='55000';
  end if;
 end if;
 v_job:=private.pbx_enqueue_job(p_organization_id,v_vps,p_kind,v_key,(select auth.uid()),v_params);
 perform private.pbx_audit('user',(select auth.uid()),v_vps,p_organization_id,v_job,'job_requested',jsonb_build_object('kind',p_kind));
 return jsonb_build_object('job_id',v_job,'reused',false);
end;
$$;

-- Estado exibido ao CRM. Administrador geral vê detalhes; membros da empresa veem apenas o essencial.
create function public.pbx_central_progress(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 c public.pbx_centrals%rowtype; j public.pbx_provisioning_jobs%rowtype; v_platform boolean; v_fresh boolean:=false;
 v_agent_seen timestamptz; v_steps jsonb; v_display text; v_setup jsonb;
begin
 if (select auth.uid()) is null then raise exception 'Sessao obrigatoria.' using errcode='42501'; end if;
 v_platform:=private.pbx_is_platform_admin();
 if not v_platform and not (private.is_organization_member(p_organization_id)
   and (private.has_effective_organization_permission(p_organization_id,'pbx.manage') or private.has_effective_organization_permission(p_organization_id,'pbx.view'))) then
  raise exception 'Sem permissao para consultar a central.' using errcode='42501';
 end if;
 select * into c from public.pbx_centrals where organization_id=p_organization_id;
 if found and c.agent_id is not null then
  select a.last_seen_at into v_agent_seen from public.pbx_agents a where a.id=c.agent_id and a.enabled;
  v_fresh:=private.pbx_agent_runtime_ready(c.agent_id)
   or (private.is_platform_organization(p_organization_id) and coalesce(v_agent_seen>now()-interval '3 minutes',false));
 end if;
 select * into j from public.pbx_provisioning_jobs where organization_id=p_organization_id order by created_at desc limit 1;
 if found then
  select coalesce(jsonb_agg(jsonb_build_object('key',s.step_key,'position',s.position,'status',s.status,
    'detail',case when v_platform then s.detail else null end,'started_at',s.started_at,'finished_at',s.finished_at) order by s.position),'[]'::jsonb)
  into v_steps from public.pbx_provisioning_steps s where s.job_id=j.id;
 end if;
 v_display:=private.pbx_central_display_status(case when c.organization_id is null then null else c.status end,v_fresh,c.observed_service,true);
 return jsonb_build_object(
  'organization_id',p_organization_id,
  'status',v_display,
  'stored_status',c.status,
  'source',c.source,
  'is_platform',private.is_platform_organization(p_organization_id),
  'module_enabled',private.pbx_org_enabled(p_organization_id),
  'setup_completed_at',c.setup_completed_at,
  'activated_at',c.activated_at,
  'last_seen_at',v_agent_seen,
  'error',case when v_platform then coalesce(j.error,c.last_error) else null end,
  'job',case when j.id is null then null else jsonb_build_object('id',j.id,'kind',j.kind,'status',j.status,'attempt',j.attempt,
    'max_attempts',j.max_attempts,'created_at',j.created_at,'finished_at',j.finished_at,'steps',coalesce(v_steps,'[]'::jsonb)) end);
end;
$$;

-- Marca o assistente inicial como concluído (administrador da empresa ou da plataforma).
create function public.pbx_central_complete_setup(p_organization_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if (select auth.uid()) is null or not (private.pbx_is_platform_admin()
   or (private.is_organization_member(p_organization_id) and private.has_effective_organization_permission(p_organization_id,'pbx.manage'))) then
  raise exception 'Sem permissao para concluir a configuracao.' using errcode='42501';
 end if;
 update public.pbx_centrals set setup_completed_at=coalesce(setup_completed_at,now()),updated_at=now()
 where organization_id=p_organization_id and status='active';
 return found;
end;
$$;

create function public.pbx_platform_infrastructure()
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_hosts jsonb; v_jobs jsonb; v_centrals jsonb;
begin
 if not private.pbx_is_platform_admin() then raise exception 'Sem permissao para consultar a infraestrutura PABX.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',h.id,'name',h.name,'enabled',h.enabled,'revoked',h.revoked_at is not null,'enrolled',h.public_key is not null,
   'last_seen_at',h.last_seen_at,'online',coalesce(h.last_seen_at>now()-interval '3 minutes',false),
   'agent_version',h.agent_version,'asterisk_version',h.asterisk_version,'metrics',h.metrics,'metrics_at',h.metrics_at,
   'max_centrals',h.max_centrals,
   'centrals_total',(select count(*) from public.pbx_centrals c where c.vps_id=h.id),
   'centrals_active',(select count(*) from public.pbx_centrals c where c.vps_id=h.id and c.status='active'),
   'centrals_suspended',(select count(*) from public.pbx_centrals c where c.vps_id=h.id and c.status='suspended'),
   'centrals_failed',(select count(*) from public.pbx_centrals c where c.vps_id=h.id and c.status='failed')
  ) order by h.created_at),'[]'::jsonb) into v_hosts from public.pbx_vps_hosts h;
 select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.sort_at desc),'[]'::jsonb) into v_centrals from (
  select c.organization_id,o.name as organization_name,c.vps_id,c.status as stored_status,c.source,private.is_platform_organization(c.organization_id) as is_platform,c.last_error as error,c.observed_service,
   c.activated_at,c.updated_at as sort_at,
   private.pbx_central_display_status(c.status,
    coalesce(private.pbx_agent_runtime_ready(c.agent_id) or (private.is_platform_organization(c.organization_id) and coalesce((select a.last_seen_at>now()-interval '3 minutes' from public.pbx_agents a where a.id=c.agent_id and a.enabled),false)),false),
    c.observed_service,true) as status,
   (select a.last_seen_at from public.pbx_agents a where a.id=c.agent_id) as last_seen_at
  from public.pbx_centrals c join public.organizations o on o.id=c.organization_id
  order by c.updated_at desc limit 200) t;
 select coalesce(jsonb_agg(jsonb_build_object('id',j.id,'organization_id',j.organization_id,'organization_name',o.name,'vps_id',j.vps_id,
   'kind',j.kind,'status',j.status,'attempt',j.attempt,'max_attempts',j.max_attempts,'error',j.error,'created_at',j.created_at,'finished_at',j.finished_at,
   'steps',(select coalesce(jsonb_agg(jsonb_build_object('key',s.step_key,'status',s.status,'detail',s.detail) order by s.position),'[]'::jsonb)
     from public.pbx_provisioning_steps s where s.job_id=j.id)) order by j.created_at desc),'[]'::jsonb)
 into v_jobs from (select * from public.pbx_provisioning_jobs order by created_at desc limit 40) j join public.organizations o on o.id=j.organization_id;
 return jsonb_build_object('hosts',v_hosts,'centrals',v_centrals,'jobs',v_jobs);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs do provisionador (somente service_role, chamadas pela Edge Function após assinatura)
-- ---------------------------------------------------------------------------
create function public.pbx_vps_enroll(p_token_hash text,p_public_key text,p_agent_version text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare e public.pbx_vps_enrollments%rowtype;
begin
 if p_public_key is null or p_public_key !~ '^[A-Za-z0-9+/]{43}=$' or octet_length(decode(p_public_key,'base64'))<>32 then
  raise exception 'Chave publica invalida.' using errcode='23514';
 end if;
 if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then raise exception 'Token invalido.' using errcode='28000'; end if;
 select * into e from public.pbx_vps_enrollments where token_hash=p_token_hash for update;
 if not found or e.used_at is not null or e.expires_at<=now() then raise exception 'Token invalido ou expirado.' using errcode='28000'; end if;
 update public.pbx_vps_enrollments set used_at=now() where id=e.id;
 update public.pbx_vps_hosts set public_key=p_public_key,next_public_key=null,last_sequence=0,last_seen_at=now(),
  agent_version=left(p_agent_version,40),enabled=true
 where id=e.vps_id and revoked_at is null;
 if not found then raise exception 'VPS revogada.' using errcode='28000'; end if;
 perform private.pbx_audit('vps',null,e.vps_id,null,null,'vps_enrolled');
 return e.vps_id;
end;
$$;

-- Batimento: grava métricas e inventário, recupera leases vencidos e devolve a cadência.
create function public.pbx_vps_heartbeat(p_vps_id uuid,p_info jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 h public.pbx_vps_hosts%rowtype; v_metrics jsonb; v_observed jsonb; j record; v_busy boolean; v_recent boolean; v_desired jsonb;
begin
 select * into h from public.pbx_vps_hosts where id=p_vps_id and enabled and revoked_at is null for update;
 if not found then raise exception 'VPS nao autorizada.' using errcode='42501'; end if;
 if jsonb_typeof(p_info) is distinct from 'object' then raise exception 'Batimento invalido.' using errcode='22023'; end if;
 v_metrics:=coalesce(p_info->'metrics','{}'::jsonb);
 if jsonb_typeof(v_metrics) is distinct from 'object' or pg_column_size(v_metrics)>2048 then v_metrics:='{}'::jsonb; end if;
 v_observed:=coalesce(p_info->'observed','[]'::jsonb);
 if jsonb_typeof(v_observed) is distinct from 'array' or jsonb_array_length(v_observed)>200
   or exists(select 1 from jsonb_array_elements(v_observed) x where jsonb_typeof(x) is distinct from 'object'
     or coalesce(x->>'organization_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or coalesce(x->>'service','') not in ('active','inactive','missing')) then
  v_observed:='[]'::jsonb;
 end if;
 update public.pbx_vps_hosts set last_seen_at=now(),agent_version=left(coalesce(p_info->>'agent_version',agent_version),40),
  asterisk_version=left(coalesce(p_info->>'asterisk_version',asterisk_version),80),metrics=v_metrics,metrics_at=now(),
  observed=v_observed,observed_at=now() where id=h.id;
 -- Centrais adotadas ainda sem VPS (backfill da migração) são vinculadas à VPS que as observa.
 update public.pbx_centrals c set vps_id=h.id,updated_at=now()
 from (select (x->>'organization_id')::uuid as org from jsonb_array_elements(v_observed) x) o
 where c.organization_id=o.org and c.vps_id is null and c.source='adopted';
 -- Reconciliação: o estado observado da VPS atualiza apenas centrais vinculadas a ESTA VPS.
 update public.pbx_centrals c set observed_service=o.service,observed_at=now()
 from (select (x->>'organization_id')::uuid as org,x->>'service' as service from jsonb_array_elements(v_observed) x) o
 where c.organization_id=o.org and c.vps_id=h.id and (c.observed_service is distinct from o.service or c.observed_at is null or c.observed_at<now()-interval '10 minutes');
 -- Perfis que existem na VPS e já têm agente habilitado no CRM são adotados sem alterar nada.
 insert into public.pbx_centrals(organization_id,vps_id,agent_id,status,source,observed_service,observed_at,activated_at,setup_completed_at)
 select (x->>'organization_id')::uuid,h.id,a.id,'active','adopted',x->>'service',now(),now(),now()
 from jsonb_array_elements(v_observed) x
 join public.pbx_agents a on a.organization_id=(x->>'organization_id')::uuid and a.enabled
 where x->>'service' in ('active','inactive')
 on conflict (organization_id) do nothing;
 -- Recuperação: lease vencido volta à fila (ou falha após as tentativas).
 for j in select * from public.pbx_provisioning_jobs where vps_id=h.id and status='running' and lease_expires_at<now() for update skip locked loop
  if j.attempt>=j.max_attempts then
   update public.pbx_provisioning_jobs set status='failed',finished_at=now(),error='Tempo esgotado: a VPS parou de responder durante a operacao.' where id=j.id;
   update public.pbx_provisioning_steps set status='failed',detail='Interrompido por tempo esgotado.',finished_at=now() where job_id=j.id and status='running';
   if j.kind='provision' then update public.pbx_centrals set status='failed',last_error='Tempo esgotado durante a ativacao.',updated_at=now() where organization_id=j.organization_id and status in ('pending','provisioning'); end if;
   perform private.pbx_audit('system',null,h.id,j.organization_id,j.id,'job_timeout');
  else
   update public.pbx_provisioning_jobs set status='queued',lease_expires_at=null,next_attempt_at=now()+(j.attempt*interval '20 seconds') where id=j.id;
   update public.pbx_provisioning_steps set status='pending',detail=null where job_id=j.id and status='running';
   perform private.pbx_audit('system',null,h.id,j.organization_id,j.id,'job_recovered',jsonb_build_object('attempt',j.attempt));
  end if;
 end loop;
 select exists(select 1 from public.pbx_provisioning_jobs where vps_id=h.id and status in ('queued','running')) into v_busy;
 select exists(select 1 from public.pbx_provisioning_jobs where vps_id=h.id and created_at>now()-interval '10 minutes') into v_recent;
 -- Estado desejado só é reenviado quando muda (evita tráfego e CPU na VPS).
 select coalesce(jsonb_agg(jsonb_build_object('organization_id',c.organization_id,'state',case when c.status='suspended' then 'suspended' else 'active' end) order by c.organization_id),'[]'::jsonb)
 into v_desired from public.pbx_centrals c where c.vps_id=h.id and c.status in ('active','suspended') and c.source='provisioned';
 return jsonb_build_object('next_poll_seconds',case when v_busy then 3 when v_recent then 12 else 30 end,
  'desired_hash',encode(sha256(convert_to(v_desired::text,'UTF8')),'hex'),
  'desired',case when p_info->>'desired_hash' is distinct from encode(sha256(convert_to(v_desired::text,'UTF8')),'hex') then v_desired else null end);
end;
$$;

create function public.pbx_vps_claim_job(p_vps_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.pbx_provisioning_jobs%rowtype; c public.pbx_centrals%rowtype; v_steps jsonb;
begin
 if not exists(select 1 from public.pbx_vps_hosts where id=p_vps_id and enabled and revoked_at is null) then raise exception 'VPS nao autorizada.' using errcode='42501'; end if;
 -- Uma operação por vez por VPS (a VPS compartilha um único Asterisk).
 if exists(select 1 from public.pbx_provisioning_jobs where vps_id=p_vps_id and status='running' and lease_expires_at>=now()) then return null; end if;
 select * into j from public.pbx_provisioning_jobs where vps_id=p_vps_id and status='queued' and next_attempt_at<=now()
  order by created_at limit 1 for update skip locked;
 if not found then return null; end if;
 -- Reavalia a elegibilidade no momento da execução (o módulo pode ter sido desligado depois do pedido).
 if j.kind in ('provision','resume') and not private.pbx_org_enabled(j.organization_id) then
  update public.pbx_provisioning_jobs set status='failed',finished_at=now(),error='Modulo PABX indisponivel para a empresa.' where id=j.id;
  update public.pbx_centrals set status=case when j.kind='resume' then 'suspended' else 'failed' end,last_error='Modulo PABX indisponivel para a empresa.',updated_at=now() where organization_id=j.organization_id;
  perform private.pbx_audit('system',null,p_vps_id,j.organization_id,j.id,'job_rejected',jsonb_build_object('reason','module_disabled'));
  return null;
 end if;
 update public.pbx_provisioning_jobs set status='running',attempt=attempt+1,claimed_at=now(),lease_expires_at=now()+interval '10 minutes' where id=j.id returning * into j;
 if j.kind='provision' then update public.pbx_centrals set status='provisioning',last_error=null,updated_at=now() where organization_id=j.organization_id; end if;
 select * into c from public.pbx_centrals where organization_id=j.organization_id;
 select coalesce(jsonb_agg(jsonb_build_object('key',s.step_key,'status',s.status) order by s.position),'[]'::jsonb) into v_steps from public.pbx_provisioning_steps s where s.job_id=j.id;
 perform private.pbx_audit('vps',null,p_vps_id,j.organization_id,j.id,'job_claimed',jsonb_build_object('kind',j.kind,'attempt',j.attempt));
 return jsonb_build_object('id',j.id,'kind',j.kind,'organization_id',j.organization_id,'attempt',j.attempt,
  'params',j.params,'agent_id',c.agent_id,'is_platform',private.is_platform_organization(j.organization_id),
  'adopted',coalesce(c.source='adopted',false),'steps',v_steps);
end;
$$;

create function public.pbx_vps_report_step(p_vps_id uuid,p_job_id uuid,p_step text,p_status text,p_detail text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare j public.pbx_provisioning_jobs%rowtype;
begin
 if p_status not in ('running','done','failed','skipped') then raise exception 'Estado de etapa invalido.' using errcode='22023'; end if;
 select * into j from public.pbx_provisioning_jobs where id=p_job_id and vps_id=p_vps_id and status='running' for update;
 if not found then return false; end if;
 update public.pbx_provisioning_steps set status=p_status,detail=private.pbx_safe_text(p_detail),attempt=j.attempt,
  started_at=case when p_status='running' then now() else coalesce(started_at,now()) end,
  finished_at=case when p_status='running' then null else now() end
 where job_id=p_job_id and step_key=p_step;
 if not found then raise exception 'Etapa desconhecida.' using errcode='22023'; end if;
 update public.pbx_provisioning_jobs set lease_expires_at=now()+interval '10 minutes' where id=j.id;
 return true;
end;
$$;

-- A chave pública é gerada na VPS; a privada nunca sai de lá. Registro idempotente e sem regenerar
-- credenciais existentes: chave diferente da já autorizada é recusada.
create function public.pbx_vps_register_agent(p_vps_id uuid,p_job_id uuid,p_public_key text)
returns uuid language plpgsql security definer set search_path='' as $$
declare j public.pbx_provisioning_jobs%rowtype; v_agent public.pbx_agents%rowtype; v_id uuid;
begin
 select * into j from public.pbx_provisioning_jobs where id=p_job_id and vps_id=p_vps_id and status='running' and kind='provision' for update;
 if not found then raise exception 'Operacao invalida para registrar o agente.' using errcode='42501'; end if;
 if not private.pbx_org_enabled(j.organization_id) or private.is_platform_organization(j.organization_id) then
  raise exception 'Empresa nao elegivel ao provisionamento automatico.' using errcode='55000';
 end if;
 if p_public_key is null or p_public_key !~ '^[A-Za-z0-9+/]{43}=$' or octet_length(decode(p_public_key,'base64'))<>32 then
  raise exception 'Chave publica invalida.' using errcode='23514';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('pbx-central:'||j.organization_id::text,0));
 select * into v_agent from public.pbx_agents where organization_id=j.organization_id and enabled order by created_at desc limit 1;
 if found then
  if v_agent.public_key=p_public_key then v_id:=v_agent.id;
  else raise exception 'Ja existe um agente ativo com outra chave. Revogue-o antes de reprovisionar.' using errcode='23505'; end if;
 else
  insert into public.pbx_agents(organization_id,label,public_key) values(j.organization_id,'Central automatica',p_public_key) returning id into v_id;
 end if;
 update public.pbx_centrals set agent_id=v_id,updated_at=now() where organization_id=j.organization_id;
 perform private.pbx_audit('vps',null,p_vps_id,j.organization_id,j.id,'agent_key_authorized',jsonb_build_object('agent_id',v_id));
 return v_id;
end;
$$;

-- Validação do canal seguro: o agente da empresa precisa ter sido admitido pela ponte recentemente.
create function public.pbx_vps_agent_ready(p_vps_id uuid,p_job_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.pbx_provisioning_jobs%rowtype; c public.pbx_centrals%rowtype; v_ready boolean;
begin
 select * into j from public.pbx_provisioning_jobs where id=p_job_id and vps_id=p_vps_id and status='running';
 if not found then raise exception 'Operacao invalida.' using errcode='42501'; end if;
 select * into c from public.pbx_centrals where organization_id=j.organization_id;
 v_ready:=c.agent_id is not null and (private.pbx_agent_runtime_ready(c.agent_id)
  or (private.is_platform_organization(j.organization_id) and exists(select 1 from public.pbx_agents a where a.id=c.agent_id and a.enabled and a.last_seen_at>now()-interval '3 minutes')));
 update public.pbx_provisioning_jobs set lease_expires_at=now()+interval '10 minutes' where id=j.id;
 return jsonb_build_object('ready',coalesce(v_ready,false));
end;
$$;

create function public.pbx_vps_finish_job(p_vps_id uuid,p_job_id uuid,p_ok boolean,p_error text default null,p_retryable boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.pbx_provisioning_jobs%rowtype; v_err text:=private.pbx_safe_text(p_error); v_retry boolean;
begin
 select * into j from public.pbx_provisioning_jobs where id=p_job_id and vps_id=p_vps_id and status='running' for update;
 if not found then return jsonb_build_object('accepted',false); end if;
 if p_ok then
  update public.pbx_provisioning_jobs set status='succeeded',finished_at=now(),error=null,lease_expires_at=null where id=j.id;
  update public.pbx_provisioning_steps set status='done',finished_at=coalesce(finished_at,now()) where job_id=j.id and status in ('pending','running');
  if j.kind='provision' then
   update public.pbx_centrals set status='active',last_error=null,fresh_key_required=false,activated_at=coalesce(activated_at,now()),updated_at=now() where organization_id=j.organization_id;
  elsif j.kind='suspend' then
   update public.pbx_agents set enabled=false,capability_seen_at=null,profile_id=null,profile_context=null where organization_id=j.organization_id and enabled;
   update public.pbx_centrals set status='suspended',updated_at=now() where organization_id=j.organization_id;
  elsif j.kind='resume' then
   update public.pbx_agents set enabled=true where id=(select agent_id from public.pbx_centrals where organization_id=j.organization_id);
   update public.pbx_centrals set status='active',last_error=null,updated_at=now() where organization_id=j.organization_id;
  elsif j.kind='revoke' then
   update public.pbx_agents set enabled=false,capability_seen_at=null,profile_id=null,profile_context=null,next_public_key=null where organization_id=j.organization_id and enabled;
   update public.pbx_centrals set status='revoked',agent_id=null,fresh_key_required=true,last_error=null,updated_at=now() where organization_id=j.organization_id;
  else
   update public.pbx_centrals set last_error=null,updated_at=now() where organization_id=j.organization_id;
  end if;
  perform private.pbx_audit('vps',null,p_vps_id,j.organization_id,j.id,'job_succeeded',jsonb_build_object('kind',j.kind));
  return jsonb_build_object('accepted',true,'final','succeeded');
 end if;
 v_retry:=coalesce(p_retryable,false) and j.attempt<j.max_attempts;
 if v_retry then
  update public.pbx_provisioning_jobs set status='queued',lease_expires_at=null,error=v_err,next_attempt_at=now()+(j.attempt*interval '30 seconds') where id=j.id;
  update public.pbx_provisioning_steps set status='pending',detail='Nova tentativa agendada.' where job_id=j.id and status in ('running','failed');
  perform private.pbx_audit('vps',null,p_vps_id,j.organization_id,j.id,'job_retry_scheduled',jsonb_build_object('attempt',j.attempt));
  return jsonb_build_object('accepted',true,'final','retry');
 end if;
 update public.pbx_provisioning_jobs set status='failed',finished_at=now(),error=coalesce(v_err,'Falha na operacao.'),lease_expires_at=null where id=j.id;
 update public.pbx_provisioning_steps set status='failed',detail=coalesce(detail,v_err),finished_at=coalesce(finished_at,now()) where job_id=j.id and status='running';
 if j.kind='provision' then
  update public.pbx_centrals set status='failed',last_error=coalesce(v_err,'Falha na ativacao.'),updated_at=now() where organization_id=j.organization_id;
 else
  update public.pbx_centrals set last_error=coalesce(v_err,'Falha na operacao.'),updated_at=now() where organization_id=j.organization_id;
 end if;
 perform private.pbx_audit('vps',null,p_vps_id,j.organization_id,j.id,'job_failed',jsonb_build_object('kind',j.kind));
 return jsonb_build_object('accepted',true,'final','failed');
end;
$$;

-- Rotação: a chave nova do agente da empresa fica "pendente" e é promovida pela ponte na
-- primeira assinatura válida. Evita janela sem comunicação.
create function public.pbx_vps_stage_agent_key(p_vps_id uuid,p_job_id uuid,p_public_key text)
returns uuid language plpgsql security definer set search_path='' as $$
declare j public.pbx_provisioning_jobs%rowtype; v_id uuid;
begin
 select * into j from public.pbx_provisioning_jobs where id=p_job_id and vps_id=p_vps_id and status='running' and kind='rotate_key' for update;
 if not found then raise exception 'Operacao invalida para rotacionar a chave.' using errcode='42501'; end if;
 if p_public_key is null or p_public_key !~ '^[A-Za-z0-9+/]{43}=$' or octet_length(decode(p_public_key,'base64'))<>32 then
  raise exception 'Chave publica invalida.' using errcode='23514';
 end if;
 update public.pbx_agents set next_public_key=p_public_key
 where id=(select agent_id from public.pbx_centrals where organization_id=j.organization_id and vps_id=p_vps_id) and organization_id=j.organization_id and enabled
 returning id into v_id;
 if v_id is null then raise exception 'Agente da empresa indisponivel.' using errcode='55000'; end if;
 perform private.pbx_audit('vps',null,p_vps_id,j.organization_id,j.id,'agent_key_staged');
 return v_id;
end;
$$;

-- Rotação da chave da própria VPS (assinada pela chave atual na Edge Function).
create function public.pbx_vps_stage_key(p_vps_id uuid,p_public_key text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_public_key is null or p_public_key !~ '^[A-Za-z0-9+/]{43}=$' or octet_length(decode(p_public_key,'base64'))<>32 then
  raise exception 'Chave publica invalida.' using errcode='23514';
 end if;
 update public.pbx_vps_hosts set next_public_key=p_public_key where id=p_vps_id and enabled and revoked_at is null;
 if found then perform private.pbx_audit('vps',null,p_vps_id,null,null,'vps_key_staged'); end if;
 return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------------
revoke all on function private.pbx_audit(text,uuid,uuid,uuid,uuid,text,jsonb), private.pbx_safe_text(text), private.pbx_steps_for(text),
 private.pbx_enqueue_job(uuid,uuid,text,text,uuid,jsonb), private.pbx_is_platform_admin(),
 private.pbx_central_display_status(text,boolean,text,boolean), private.pbx_pick_vps(), private.pbx_provisioning_audit_immutable()
 from public, anon, authenticated, service_role;

revoke all on function public.pbx_vps_register(text), public.pbx_vps_new_enrollment(uuid), public.pbx_vps_set_enabled(uuid,boolean),
 public.pbx_vps_revoke(uuid), public.pbx_central_request(uuid,text,text), public.pbx_central_progress(uuid),
 public.pbx_central_complete_setup(uuid), public.pbx_platform_infrastructure()
 from public, anon, authenticated, service_role;
grant execute on function public.pbx_vps_register(text), public.pbx_vps_new_enrollment(uuid), public.pbx_vps_set_enabled(uuid,boolean),
 public.pbx_vps_revoke(uuid), public.pbx_central_request(uuid,text,text), public.pbx_central_progress(uuid),
 public.pbx_central_complete_setup(uuid), public.pbx_platform_infrastructure() to authenticated;

revoke all on function public.pbx_vps_enroll(text,text,text), public.pbx_vps_heartbeat(uuid,jsonb), public.pbx_vps_claim_job(uuid),
 public.pbx_vps_report_step(uuid,uuid,text,text,text), public.pbx_vps_register_agent(uuid,uuid,text), public.pbx_vps_agent_ready(uuid,uuid),
 public.pbx_vps_finish_job(uuid,uuid,boolean,text,boolean), public.pbx_vps_stage_agent_key(uuid,uuid,text), public.pbx_vps_stage_key(uuid,text)
 from public, anon, authenticated, service_role;
grant execute on function public.pbx_vps_enroll(text,text,text), public.pbx_vps_heartbeat(uuid,jsonb), public.pbx_vps_claim_job(uuid),
 public.pbx_vps_report_step(uuid,uuid,text,text,text), public.pbx_vps_register_agent(uuid,uuid,text), public.pbx_vps_agent_ready(uuid,uuid),
 public.pbx_vps_finish_job(uuid,uuid,boolean,text,boolean), public.pbx_vps_stage_agent_key(uuid,uuid,text), public.pbx_vps_stage_key(uuid,text) to service_role;

-- ---------------------------------------------------------------------------
-- Adoção das centrais existentes: registra o que já funciona SEM alterar chaves,
-- credenciais ou agentes. A VPS é vinculada quando o provisionador se cadastra.
-- ---------------------------------------------------------------------------
insert into public.pbx_centrals(organization_id,agent_id,status,source,activated_at,setup_completed_at)
select distinct on (a.organization_id) a.organization_id,a.id,'active','adopted',a.created_at,now()
from public.pbx_agents a
where a.enabled and exists(select 1 from public.organizations o where o.id=a.organization_id)
order by a.organization_id,a.created_at desc
on conflict (organization_id) do nothing;
