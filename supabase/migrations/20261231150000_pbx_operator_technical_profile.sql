-- Separate the customer-facing carrier name from the reusable SIP technical profile.
-- Metadata only: keep the catalog ID, connection documents, credentials and signaling permissions.
alter table private.pbx_sip_operators add column technical_profile text
  constraint pbx_sip_operators_technical_profile_check check (technical_profile is null or
    (char_length(technical_profile) between 1 and 60 and technical_profile !~ '[[:cntrl:]]'));

create or replace function private.pbx_sip_operator_json(o private.pbx_sip_operators, p_admin boolean)
returns jsonb language sql stable set search_path to '' as $function$
  select jsonb_build_object('id', o.id, 'name', o.name, 'technical_profile', o.technical_profile, 'host', o.host, 'port', o.port, 'transport', o.transport,
    'auth_mode', o.auth_mode, 'realm', o.realm,
    'signaling_cidrs', coalesce((select jsonb_agg(n::text) from unnest(o.signaling_cidrs) n), '[]'::jsonb),
    'options', o.options, 'shared_signaling', o.shared_signaling, 'status', o.status, 'revision', o.revision)
    || case when p_admin then jsonb_build_object('updated_at', o.updated_at, 'homologated_at', o.homologated_at) else '{}'::jsonb end;
$function$;
create or replace function private.pbx_save_sip_operator(p_operator_id uuid, p_expected_revision bigint, p_operator jsonb)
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
       array['name','technical_profile','host','port','transport','auth_mode','realm','signaling_cidrs','options','shared_signaling','status'],
       array['name','host','port','transport','auth_mode','signaling_cidrs','options','shared_signaling','status'])
     or (p_operator ? 'technical_profile' and jsonb_typeof(p_operator->'technical_profile') not in ('string','null'))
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
    insert into private.pbx_sip_operators (name, technical_profile, host, port, transport, auth_mode, realm, signaling_cidrs, options, shared_signaling, status,
      created_by, updated_by, homologated_at, homologated_by)
    values (btrim(p_operator->>'name'), nullif(btrim(p_operator->>'technical_profile'), ''), lower(p_operator->>'host'), (p_operator->>'port')::integer, p_operator->>'transport',
      p_operator->>'auth_mode', coalesce(p_operator->>'realm', '*'), networks, opt, v_shared, v_status, auth.uid(), auth.uid(),
      case when v_status = 'homologated' then now() end, case when v_status = 'homologated' then auth.uid() end)
    returning * into saved;
  else
    select * into current_row from private.pbx_sip_operators where id = p_operator_id for update;
    if not found or current_row.revision is distinct from p_expected_revision then
      raise exception 'Operator changed; refresh before saving' using errcode = '40001';
    end if;
    update private.pbx_sip_operators set name = btrim(p_operator->>'name'), technical_profile = case when p_operator ? 'technical_profile' then nullif(btrim(p_operator->>'technical_profile'), '') else current_row.technical_profile end, host = lower(p_operator->>'host'),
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

-- Rename only the known seeded record and audit the metadata change.
with renamed as (
  update private.pbx_sip_operators set name='Linha Virtual', technical_profile='FVX',
    revision=revision+1, updated_at=now(), updated_by=null
  where lower(name)='fvx' and lower(host)='sip2.fvx.com.br' and port=5060 and transport='udp'
    and not exists (select 1 from private.pbx_sip_operators where lower(name)='linha virtual')
  returning *
)
insert into private.pbx_sip_operator_audit(operator_id,revision,actor_id,snapshot)
select id,revision,null,private.pbx_sip_operator_json(ROW(renamed.*)::private.pbx_sip_operators,false) from renamed;
