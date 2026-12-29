-- Catálogo global de operadoras SIP homologadas, evidência de chamadas por conta e
-- compartilhamento restrito de IP de sinalização entre empresas.
-- Não destrutiva: não altera documentos, credenciais, rotas nem linhas existentes.

create table private.pbx_sip_operators (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  host text not null,
  port integer not null default 5060,
  transport text not null default 'udp',
  auth_mode text not null default 'registration',
  realm text not null default '*',
  signaling_cidrs cidr[] not null default '{}',
  options jsonb not null default '{}'::jsonb,
  shared_signaling boolean not null default false,
  status text not null default 'draft',
  revision bigint not null default 1,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  homologated_at timestamptz,
  homologated_by uuid,
  constraint pbx_sip_operators_name_check check (char_length(name) between 2 and 60 and name !~ '[[:cntrl:]]'),
  constraint pbx_sip_operators_port_check check (port between 1 and 65535),
  constraint pbx_sip_operators_transport_check check (transport in ('udp','tcp','tls')),
  constraint pbx_sip_operators_auth_check check (auth_mode in ('registration','ip')),
  constraint pbx_sip_operators_status_check check (status in ('draft','homologated','disabled')),
  constraint pbx_sip_operators_shared_check check (not shared_signaling or (auth_mode = 'registration' and cardinality(signaling_cidrs) > 0))
);
create unique index pbx_sip_operators_name_key on private.pbx_sip_operators (lower(name));
alter table private.pbx_sip_operators enable row level security;
revoke all on table private.pbx_sip_operators from public, anon, authenticated, service_role;

create table private.pbx_sip_operator_audit (
  id bigint generated always as identity primary key,
  operator_id uuid not null references private.pbx_sip_operators(id),
  revision bigint not null,
  actor_id uuid,
  snapshot jsonb not null,
  changed_at timestamptz not null default now()
);
create index pbx_sip_operator_audit_operator_idx on private.pbx_sip_operator_audit (operator_id, id desc);
alter table private.pbx_sip_operator_audit enable row level security;
revoke all on table private.pbx_sip_operator_audit from public, anon, authenticated, service_role;

-- Parâmetros já aplicados e em funcionamento; nenhum usuário, senha, número, ramal ou fila.
insert into private.pbx_sip_operators (name, host, port, transport, auth_mode, signaling_cidrs, options, shared_signaling, status, homologated_at)
values ('FVX', 'sip2.fvx.com.br', 5060, 'udp', 'registration', array['208.89.105.205/32']::cidr[], '{"did_source":"registered_account"}'::jsonb, true, 'homologated', now());

alter table private.pbx_universal_capabilities add column shared_signaling boolean not null default false;

create function private.pbx_signaling_network_narrow(p_network cidr)
returns boolean language sql immutable set search_path to '' as $function$
  select coalesce(masklen(p_network) >= case family(p_network) when 4 then 22 else 48 end, false);
$function$;
revoke all on function private.pbx_signaling_network_narrow(cidr) from public, anon, authenticated, service_role;

-- Só é verdadeiro quando TODAS as condições valem: empresas diferentes; as duas contas por registro SIP, no
-- mesmo servidor de uma operadora homologada e marcada com suporte confirmado; redes contidas nas publicadas
-- pela operadora; e a central confirmou, há pouco, que não existe regra por IP nem endpoint anônimo capaz de
-- capturar uma chamada não identificada. Autenticação por IP continua exclusiva entre empresas.
create function private.pbx_shared_signaling_allowed(
  p_org uuid, p_agent uuid, p_connection jsonb, p_network cidr,
  p_other_org uuid, p_other_connection uuid, p_other_network cidr)
returns boolean language sql stable security definer set search_path to '' as $function$
  select coalesce(p_other_org <> p_org and p_connection->>'auth_mode' = 'registration'
    and exists (select 1 from private.pbx_universal_capabilities cap
      where cap.agent_id = p_agent and cap.organization_id = p_org and cap.enabled and cap.shared_signaling
        and cap.seen_at > now() - interval '95 seconds' and cap.seen_at <= now() + interval '5 seconds')
    and exists (select 1 from private.pbx_sip_operators o
      join private.pbx_universal_configs other on other.organization_id = p_other_org
      cross join lateral jsonb_array_elements(other.document->'connections') peer
      where o.status = 'homologated' and o.shared_signaling and o.auth_mode = 'registration'
        and lower(o.host) = lower(p_connection->>'host')
        and o.port::text = p_connection->>'port' and o.transport = p_connection->>'transport'
        and peer->>'id' = p_other_connection::text and peer->>'auth_mode' = 'registration'
        and lower(peer->>'host') = lower(o.host)
        and peer->>'port' = o.port::text and peer->>'transport' = o.transport
        and exists (select 1 from unnest(o.signaling_cidrs) published where p_network <<= published)
        and exists (select 1 from unnest(o.signaling_cidrs) published where p_other_network <<= published)), false);
$function$;
revoke all on function private.pbx_shared_signaling_allowed(uuid,uuid,jsonb,cidr,uuid,uuid,cidr) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.pbx_admit_universal_telephony_poll(p_agent_id uuid, p_sequence bigint, p_features jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.pbx_agents%rowtype; allow boolean;
begin
 select * into a from public.pbx_agents where id=p_agent_id for update;
 if not found or not private.pbx_agent_runtime_ready(a.id) or a.last_sequence is distinct from p_sequence or p_sequence is null or p_sequence<=0
 or a.capability_seen_at is null or a.capability_seen_at<now()-interval '5 seconds'
 or not ((private.is_platform_organization(a.organization_id) and a.protocol_version=2 and a.profile_id is null and a.profile_context is null)
 or (not private.is_platform_organization(a.organization_id) and a.protocol_version=3 and a.profile_id=a.organization_id and a.profile_context='uwi-'||replace(a.organization_id::text,'-','')))
 or exists(select 1 from private.pbx_universal_capabilities where agent_id=a.id and poll_sequence>=p_sequence) then return false; end if;
 allow=coalesce(jsonb_typeof(p_features)='array' and jsonb_array_length(p_features)<=32 and p_features ? 'universal_telephony_v1',false);
 insert into private.pbx_universal_capabilities(agent_id,organization_id,poll_sequence,seen_at,enabled) values(a.id,a.organization_id,p_sequence,now(),allow)
 -- Retain the previous delivery proof until its original expiry, so a report
 -- embedded in the next admitted poll cannot refresh its own delivery lease.
 on conflict(agent_id) do update set poll_sequence=excluded.poll_sequence,seen_at=excluded.seen_at,enabled=excluded.enabled;
 update private.pbx_universal_capabilities set hot_groups=allow and p_features ? 'universal_hot_groups_v1' where agent_id=a.id;
 update private.pbx_universal_capabilities set hot_capacity=allow and p_features ? 'universal_hot_capacity_v1' where agent_id=a.id;
 update private.pbx_universal_capabilities set optional_inbound=allow and p_features ? 'universal_optional_inbound_v1' where agent_id=a.id;
 update private.pbx_universal_capabilities set hot_inbound=allow and p_features ? 'universal_hot_inbound_v1' where agent_id=a.id;
 update private.pbx_universal_capabilities set shared_signaling=allow and p_features ? 'universal_shared_signaling_v1' where agent_id=a.id;
 return allow;
end;$function$;

CREATE OR REPLACE FUNCTION private.pbx_save_universal_telephony(p_organization_id uuid, p_expected_revision bigint, p_document jsonb, p_secrets jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cfg private.pbx_universal_configs%rowtype; agent uuid; k text; r jsonb; s record; sid uuid; cid uuid; d jsonb:=p_document; n bigint; net cidr; claim record;
begin
 if not private.pbx_has_permission(p_organization_id,'pbx.manage') then raise exception 'Permission denied' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text,786251));
 perform pg_advisory_xact_lock(786252001);
 select * into cfg from private.pbx_universal_configs where organization_id=p_organization_id for update;
 if p_expected_revision is distinct from coalesce(cfg.revision,0) then raise exception 'Configuration changed; refresh before saving' using errcode='40001'; end if;
 perform private.pbx_validate_universal(p_organization_id,d);
 -- Redes largas não são aceitas como forma de contornar a identificação da operadora.
 -- A checagem fica na gravação (não na validação do poll) para não invalidar documentos já aplicados, e não
 -- vale enquanto o roteamento está ativo: desligar (única mudança permitida nesse estado) nunca é barrado.
 if cfg.document->'routing_enabled' is distinct from 'true'::jsonb and exists(select 1 from jsonb_array_elements(d->'connections') c cross join lateral jsonb_array_elements_text(c->'inbound_cidrs') signal(network)
   where not private.pbx_signaling_network_narrow(signal.network::cidr)) then perform private.pbx_universal_error(); end if;
 if jsonb_typeof(p_secrets) is distinct from 'object' or octet_length(p_secrets::text)>30000 then perform private.pbx_universal_error(); end if;
 select id into agent from public.pbx_agents where organization_id=p_organization_id and enabled;
 if agent is null or (cfg.agent_id is not null and cfg.agent_id<>agent) then perform private.pbx_universal_error(); end if;
 -- Disable, verify zero legs and application, THEN change routes/membership/limits.
 if cfg.document->'routing_enabled'='true' then
  if d->'routing_enabled'<>'false' or (d-'routing_enabled') is distinct from (cfg.document-'routing_enabled') or p_secrets<>'{}'::jsonb then
   raise exception 'Disable routing and await application before changing configuration' using errcode='23514'; end if;
 elsif exists(select 1 from private.pbx_universal_claims where organization_id=p_organization_id)
 or exists(select 1 from private.pbx_universal_ingress_claims where organization_id=p_organization_id) then
  raise exception 'Await verified drain before changing configuration' using errcode='23514';
 end if;
 foreach k in array array['providers','contracts','connections','trunks','capacity_pools','dids','groups','outbound_routes'] loop
  for r in select value from jsonb_array_elements(d->k) loop
   cid=(r->>'id')::uuid;
   if exists(select 1 from private.pbx_universal_entities where id=cid and (organization_id<>p_organization_id or kind<>k)) then perform private.pbx_universal_error(); end if;
   insert into private.pbx_universal_entities(id,organization_id,kind) values(cid,p_organization_id,k) on conflict(id) do nothing;
  end loop;
 end loop;
 for s in select * from jsonb_each(p_secrets) loop
  if not private.pbx_universal_uuid(s.key) or jsonb_typeof(s.value)<>'string' or not exists(select 1 from jsonb_array_elements(d->'connections') a where a->>'id'=s.key and a->>'auth_mode'<>'ip') then perform private.pbx_universal_error(); end if;
  if s.value#>>'{}'='' then continue; end if;
  if char_length(s.value#>>'{}') not between 1 and 256 or (s.value#>>'{}') collate "C" ~ '[[:space:][:cntrl:]]' or (s.value#>>'{}') ~ '[-   -   ]' then raise exception 'SIP credential format unsupported' using errcode='23514'; end if;
  select secret_id into sid from private.pbx_universal_secrets where connection_id=s.key::uuid and organization_id=p_organization_id;
  begin
   if sid is null then sid=vault.create_secret(s.value#>>'{}','pbx-universal-'||s.key,'PBX connection credential');
   else perform vault.update_secret(sid,s.value#>>'{}'); end if;
  exception when others then raise exception 'Credential could not be saved' using errcode='23514'; end;
  insert into private.pbx_universal_secrets(connection_id,organization_id,secret_id) values(s.key::uuid,p_organization_id,sid) on conflict(connection_id) do update set secret_id=excluded.secret_id;
 end loop;
 if d->'routing_enabled'='true' then
  if p_secrets<>'{}'::jsonb then raise exception 'Save credentials in a disabled draft before activation' using errcode='23514'; end if;
  if not private.pbx_universal_can_activate(p_organization_id,d) then raise exception 'Activation prerequisites unavailable' using errcode='23514'; end if;
  if exists(select 1 from private.pbx_legacy_trunk_controls where host is null and (enabled or status<>'applied' or observed_enabled is distinct from false)) then raise exception 'SIP identity admission unavailable' using errcode='23514'; end if;
  for r in select value from jsonb_array_elements(d->'connections') where value->'enabled'='true' loop
   if r->>'auth_mode'<>'ip' then
    if exists(select 1 from private.pbx_sip_account_claims where lower(host)=lower(r->>'host') and lower(username)=lower(r->>'username'))
    or exists(select 1 from private.pbx_universal_claims where host=lower(r->>'host') and username=lower(r->>'username')) then raise exception 'SIP identity admission unavailable' using errcode='23514'; end if;
    insert into private.pbx_universal_claims(host,username,connection_id,organization_id) values(lower(r->>'host'),lower(r->>'username'),(r->>'id')::uuid,p_organization_id);
   end if;
   if r->'inbound_enabled'='true' then
    for net in select (value#>>'{}')::cidr from jsonb_array_elements(r->'inbound_cidrs') loop
     -- Registered accounts of the same tenant/contract may share provider signaling ACLs.
     -- PJSIP registration line tokens identify each account, not the source IP.
     -- Never relax overlaps for IP/digest identification or another organization.
     if exists(select 1 from private.pbx_universal_ingress_claims ic
       where ic.network && net and ic.connection_id<>(r->>'id')::uuid
       and not (ic.organization_id=p_organization_id and r->>'auth_mode'='registration'
         and exists(select 1 from jsonb_array_elements(d->'connections') peer
           where peer->>'id'=ic.connection_id::text and peer->>'auth_mode'='registration'
             and peer->>'provider_id'=r->>'provider_id' and peer->>'contract_id'=r->>'contract_id'
             and lower(peer->>'host')=lower(r->>'host')))
       -- Exceção entre empresas: somente operadora homologada com identificação pela conta registrada.
       and not private.pbx_shared_signaling_allowed(p_organization_id,agent,r,net,ic.organization_id,ic.connection_id,ic.network))
     then raise exception 'Inbound identity admission unavailable' using errcode='23514'; end if;
     insert into private.pbx_universal_ingress_claims(connection_id,organization_id,network) values((r->>'id')::uuid,p_organization_id,net);
    end loop;
   end if;
  end loop;
 end if;
 n=coalesce(cfg.revision,0)+1;
 insert into private.pbx_universal_configs(organization_id,agent_id,revision,document) values(p_organization_id,agent,n,d)
 on conflict(organization_id) do update set revision=excluded.revision,document=excluded.document,status='pending',last_error=null,updated_at=now();
 insert into private.pbx_universal_audit(organization_id,revision,actor_id,action) values(p_organization_id,n,auth.uid(),'save');
 return private.pbx_list_universal_telephony(p_organization_id);
exception when unique_violation then raise exception 'Telephony identity unavailable' using errcode='23514';
end;$function$;


create function private.pbx_sip_operator_json(o private.pbx_sip_operators, p_admin boolean)
returns jsonb language sql stable set search_path to '' as $function$
  select jsonb_build_object('id', o.id, 'name', o.name, 'host', o.host, 'port', o.port, 'transport', o.transport,
    'auth_mode', o.auth_mode, 'realm', o.realm,
    'signaling_cidrs', coalesce((select jsonb_agg(n::text) from unnest(o.signaling_cidrs) n), '[]'::jsonb),
    'options', o.options, 'shared_signaling', o.shared_signaling, 'status', o.status, 'revision', o.revision)
    || case when p_admin then jsonb_build_object('updated_at', o.updated_at, 'homologated_at', o.homologated_at) else '{}'::jsonb end;
$function$;
revoke all on function private.pbx_sip_operator_json(private.pbx_sip_operators, boolean) from public, anon, authenticated, service_role;

create function private.pbx_list_sip_operators(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare platform boolean := coalesce(private.pbx_is_platform_admin(), false);
begin
  if not platform and not private.pbx_has_permission(p_organization_id, 'pbx.manage') then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'platform_admin', platform,
    -- Só informa a própria empresa; não revela quais empresas usam cada operadora.
    'shared_signaling_ready', coalesce(private.pbx_has_permission(p_organization_id, 'pbx.manage') and exists (
      select 1 from private.pbx_universal_capabilities c join public.pbx_agents a on a.id = c.agent_id
      where a.organization_id = p_organization_id and c.organization_id = p_organization_id and a.enabled
        and c.enabled and c.shared_signaling and c.seen_at > now() - interval '95 seconds'), false),
    'operators', coalesce((select jsonb_agg(private.pbx_sip_operator_json(o, platform) order by lower(o.name))
      from private.pbx_sip_operators o where platform or o.status = 'homologated'), '[]'::jsonb));
end;
$function$;

create function private.pbx_save_sip_operator(p_operator_id uuid, p_expected_revision bigint, p_operator jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  current_row private.pbx_sip_operators%rowtype;
  saved private.pbx_sip_operators%rowtype;
  networks cidr[];
  opt jsonb := coalesce(p_operator->'options', '{}'::jsonb);
  v_status text := p_operator->>'status';
  v_shared boolean;
begin
  if not coalesce(private.pbx_is_platform_admin(), false) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if not private.pbx_universal_keys(p_operator,
       array['name','host','port','transport','auth_mode','realm','signaling_cidrs','options','shared_signaling','status'],
       array['name','host','port','transport','auth_mode','signaling_cidrs','options','shared_signaling','status'])
     or jsonb_typeof(p_operator->'name') <> 'string' or jsonb_typeof(p_operator->'host') <> 'string'
     or not private.pbx_sip_host_safe(p_operator->>'host')
     or coalesce(p_operator->>'port', '') !~ '^[0-9]{1,5}$'
     or jsonb_typeof(p_operator->'signaling_cidrs') <> 'array' or jsonb_array_length(p_operator->'signaling_cidrs') > 32
     or jsonb_typeof(p_operator->'shared_signaling') <> 'boolean'
     or coalesce(v_status, '') not in ('draft','homologated','disabled')
     or (coalesce(p_operator->>'realm', '*') <> '*' and not private.pbx_sip_host_safe(p_operator->>'realm'))
     or not private.pbx_universal_keys(opt, array['did_source','codecs','dtmf_mode','rtp_symmetric','force_rport','rewrite_contact'])
     or (opt ? 'did_source' and coalesce(opt->>'did_source', '') not in ('request_uri','to_header','registered_account'))
     or (opt ? 'dtmf_mode' and coalesce(opt->>'dtmf_mode', '') not in ('rfc4733','info','auto'))
     or (opt ? 'codecs' and (jsonb_typeof(opt->'codecs') <> 'array' or jsonb_array_length(opt->'codecs') not between 1 and 4
          or exists (select 1 from jsonb_array_elements(opt->'codecs') c where jsonb_typeof(c) <> 'string' or c#>>'{}' not in ('ulaw','alaw','g722','opus'))))
     or exists (select 1 from jsonb_each(opt) e where e.key in ('rtp_symmetric','force_rport','rewrite_contact') and jsonb_typeof(e.value) <> 'boolean')
  then raise exception 'Invalid operator' using errcode = '23514'; end if;

  select coalesce(array_agg(distinct n::cidr), '{}') into networks
  from jsonb_array_elements_text(p_operator->'signaling_cidrs') n;
  if exists (select 1 from unnest(networks) n where not private.pbx_signaling_network_narrow(n)) then
    raise exception 'Signaling network too broad' using errcode = '23514';
  end if;
  v_shared := (p_operator->>'shared_signaling')::boolean;

  if p_operator_id is null then
    insert into private.pbx_sip_operators (name, host, port, transport, auth_mode, realm, signaling_cidrs, options, shared_signaling, status,
      created_by, updated_by, homologated_at, homologated_by)
    values (btrim(p_operator->>'name'), lower(p_operator->>'host'), (p_operator->>'port')::integer, p_operator->>'transport',
      p_operator->>'auth_mode', coalesce(p_operator->>'realm', '*'), networks, opt, v_shared, v_status, auth.uid(), auth.uid(),
      case when v_status = 'homologated' then now() end, case when v_status = 'homologated' then auth.uid() end)
    returning * into saved;
  else
    select * into current_row from private.pbx_sip_operators where id = p_operator_id for update;
    if not found or current_row.revision is distinct from p_expected_revision then
      raise exception 'Operator changed; refresh before saving' using errcode = '40001';
    end if;
    update private.pbx_sip_operators set name = btrim(p_operator->>'name'), host = lower(p_operator->>'host'),
      port = (p_operator->>'port')::integer, transport = p_operator->>'transport', auth_mode = p_operator->>'auth_mode',
      realm = coalesce(p_operator->>'realm', '*'), signaling_cidrs = networks, options = opt, shared_signaling = v_shared,
      status = v_status, revision = revision + 1, updated_at = now(), updated_by = auth.uid(),
      homologated_at = case when v_status = 'homologated' then coalesce(homologated_at, now()) else homologated_at end,
      homologated_by = case when v_status = 'homologated' then coalesce(homologated_by, auth.uid()) else homologated_by end
    where id = p_operator_id returning * into saved;
  end if;
  -- O catálogo nunca altera a configuração já copiada para as empresas.
  insert into private.pbx_sip_operator_audit (operator_id, revision, actor_id, snapshot)
  values (saved.id, saved.revision, auth.uid(), private.pbx_sip_operator_json(saved, false));
  return private.pbx_sip_operator_json(saved, true);
exception
  when unique_violation then raise exception 'Operator name already used' using errcode = '23505';
  when invalid_text_representation or numeric_value_out_of_range then raise exception 'Invalid operator' using errcode = '23514';
end;
$function$;

-- Evidência real: só chamadas atendidas e atribuídas à conta contam como teste de entrada ou saída.
create function private.pbx_sip_connection_evidence(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not private.pbx_has_permission(p_organization_id, 'pbx.manage') then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('connection_id', e.connection_id,
      'inbound_answered_at', e.inbound_at, 'outbound_answered_at', e.outbound_at))
    from (select l.universal_connection_id as connection_id,
        max(l.answered_at) filter (where l.direction = 'inbound') as inbound_at,
        max(l.answered_at) filter (where l.direction = 'outbound') as outbound_at
      from public.pbx_call_logs l
      where l.organization_id = p_organization_id and l.started_at > now() - interval '30 days'
        and l.universal_connection_id is not null and l.answered_at is not null and l.disposition = 'ANSWERED'
      group by l.universal_connection_id) e), '[]'::jsonb);
end;
$function$;

revoke all on function private.pbx_list_sip_operators(uuid) from public, anon, authenticated, service_role;
revoke all on function private.pbx_save_sip_operator(uuid, bigint, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.pbx_sip_connection_evidence(uuid) from public, anon, authenticated, service_role;
grant execute on function private.pbx_list_sip_operators(uuid) to authenticated;
grant execute on function private.pbx_save_sip_operator(uuid, bigint, jsonb) to authenticated;
grant execute on function private.pbx_sip_connection_evidence(uuid) to authenticated;

create function public.pbx_list_sip_operators(p_organization_id uuid)
returns jsonb language sql stable set search_path to '' as $function$select private.pbx_list_sip_operators(p_organization_id);$function$;
create function public.pbx_save_sip_operator(p_operator_id uuid, p_expected_revision bigint, p_operator jsonb)
returns jsonb language sql set search_path to '' as $function$select private.pbx_save_sip_operator(p_operator_id, p_expected_revision, p_operator);$function$;
create function public.pbx_sip_connection_evidence(p_organization_id uuid)
returns jsonb language sql stable set search_path to '' as $function$select private.pbx_sip_connection_evidence(p_organization_id);$function$;

revoke all on function public.pbx_list_sip_operators(uuid) from public, anon, authenticated, service_role;
revoke all on function public.pbx_save_sip_operator(uuid, bigint, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.pbx_sip_connection_evidence(uuid) from public, anon, authenticated, service_role;
grant execute on function public.pbx_list_sip_operators(uuid) to authenticated;
grant execute on function public.pbx_save_sip_operator(uuid, bigint, jsonb) to authenticated;
grant execute on function public.pbx_sip_connection_evidence(uuid) to authenticated;
