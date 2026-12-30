-- Fixture descartável dos limites de gravação. Roda depois da fixture e dos testes do catálogo, no mesmo banco.
-- Tabelas e funções de limpeza são as da base de produção; só as dependências externas são simplificadas.
alter table public.pbx_agents add column id uuid not null default gen_random_uuid() unique, add column protocol_version integer not null default 3, add column profile_id uuid;
create function private.pbx_agent_runtime_ready(p uuid) returns boolean language sql stable security definer set search_path = '' as $$ select exists(select 1 from public.pbx_agents a where a.id = p and a.enabled) $$;
create function private.pbx_recording_ready(p uuid) returns boolean language sql stable security definer set search_path = '' as $$ select private.pbx_agent_runtime_ready(p) $$;
create function private.pbx_recording_permission(org uuid, permission text) returns boolean language sql stable security definer set search_path = '' as $$ select auth.uid() is not null and permission in ('pbx.recordings.manage','pbx.recordings.view') and private.pbx_org_enabled(org) and private.has_organization_permission(org, permission) $$;
update public.organization_members set permissions = permissions || array['pbx.recordings.manage','pbx.recordings.view'];
create table public.pbx_call_logs (id uuid primary key, organization_id uuid not null, agent_id uuid not null, event_id text not null, direction text, answered_at timestamptz, disposition text, started_at timestamptz, ended_at timestamptz, duration_seconds numeric);
create table public.pbx_audio_prompts (id uuid primary key, organization_id uuid not null, status text, storage_path text, sha256 text, size_bytes integer, duration_seconds numeric);
create table public.platform_subscriptions (id uuid primary key, organization_id uuid, plan_id uuid, status text, updated_at timestamptz default now());
create table public.platform_billing_plan_limits (plan_id uuid, limit_key text, limit_value numeric);
create table public.platform_billing_addons (id uuid primary key, is_active boolean, limit_deltas jsonb);
create table public.platform_subscription_addons (id uuid primary key default gen_random_uuid(), subscription_id uuid, addon_id uuid, quantity numeric, status text);
create table public.platform_subscription_limit_overrides (subscription_id uuid, limit_key text, mode text, limit_value numeric);
create table public.pbx_recording_policies (organization_id uuid not null, revision uuid not null, enabled boolean not null, scopes text[] not null, notice_enabled boolean not null, notice_prompt_id uuid, purpose text not null, legal_basis text, information_reference text not null, retention_days integer not null, quota_bytes bigint not null, max_duration_seconds integer not null, status text not null, error text, updated_at timestamp with time zone not null, updated_by uuid);
create table public.pbx_call_recordings (id uuid not null, organization_id uuid not null, agent_id uuid not null, call_log_id uuid not null, event_id text not null, policy_revision uuid not null, scope text not null, size_bytes bigint not null, sha256 text not null, duration_seconds numeric not null, storage_path text not null, status text not null, expires_at timestamp with time zone not null, created_at timestamp with time zone not null);
create table private.pbx_recording_policy_versions (revision uuid not null, organization_id uuid not null, policy jsonb not null, created_at timestamp with time zone not null);
alter table only public.pbx_recording_policies alter column revision set default gen_random_uuid();
alter table only public.pbx_recording_policies alter column enabled set default false;
alter table only public.pbx_recording_policies alter column scopes set default ARRAY['internal'::text, 'inbound'::text, 'outbound'::text];
alter table only public.pbx_recording_policies alter column notice_enabled set default true;
alter table only public.pbx_recording_policies alter column purpose set default ''::text;
alter table only public.pbx_recording_policies alter column information_reference set default ''::text;
alter table only public.pbx_recording_policies alter column retention_days set default 30;
alter table only public.pbx_recording_policies alter column quota_bytes set default 1073741824;
alter table only public.pbx_recording_policies alter column max_duration_seconds set default 3600;
alter table only public.pbx_recording_policies alter column status set default 'pending'::text;
alter table only public.pbx_recording_policies alter column updated_at set default now();
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_pkey PRIMARY KEY (organization_id);
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_revision_key UNIQUE (revision);
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_check CHECK (((scopes <@ ARRAY['internal'::text, 'inbound'::text, 'outbound'::text]) AND ((NOT enabled) OR (cardinality(scopes) > 0))));
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_legal_basis_check CHECK ((legal_basis = ANY (ARRAY['consent'::text, 'contract'::text, 'legal_obligation'::text, 'legitimate_interest'::text])));
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_max_duration_seconds_check CHECK (((max_duration_seconds >= 300) AND (max_duration_seconds <= 7200)));
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_quota_bytes_check CHECK (((quota_bytes >= 67108864) AND (quota_bytes <= '10737418240'::bigint)));
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_retention_days_check CHECK (((retention_days >= 1) AND (retention_days <= 90)));
alter table only public.pbx_recording_policies add constraint pbx_recording_policies_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text, 'failed'::text])));
alter table only public.pbx_call_recordings alter column id set default gen_random_uuid();
alter table only public.pbx_call_recordings alter column status set default 'uploading'::text;
alter table only public.pbx_call_recordings alter column created_at set default now();
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_pkey PRIMARY KEY (id);
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_agent_id_event_id_scope_key UNIQUE (agent_id, event_id, scope);
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_storage_path_key UNIQUE (storage_path);
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_check CHECK ((storage_path = ((((organization_id)::text || '/'::text) || (id)::text) || '.wav'::text)));
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_duration_seconds_check CHECK ((duration_seconds > (0)::numeric));
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_scope_check CHECK ((scope = ANY (ARRAY['internal'::text, 'inbound'::text, 'outbound'::text])));
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_sha256_check CHECK ((sha256 ~ '^[a-f0-9]{64}$'::text));
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_size_bytes_check CHECK (((size_bytes >= 44) AND (size_bytes <= 134217728)));
alter table only public.pbx_call_recordings add constraint pbx_call_recordings_status_check CHECK ((status = ANY (ARRAY['uploading'::text, 'ready'::text, 'purging'::text, 'deleted'::text])));
alter table only private.pbx_recording_policy_versions alter column created_at set default now();
alter table only private.pbx_recording_policy_versions add constraint pbx_recording_policy_versions_pkey PRIMARY KEY (revision);
CREATE OR REPLACE FUNCTION private.pbx_save_recording_policy(p_organization_id uuid, p_policy jsonb, p_acknowledged boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare p public.pbx_recording_policies%rowtype;begin
if not private.pbx_recording_permission(p_organization_id,'pbx.recordings.manage') then raise exception 'Forbidden' using errcode='42501';end if;
perform 1 from public.organizations where id=p_organization_id for update;
select * into p from jsonb_populate_record(null::public.pbx_recording_policies,jsonb_build_object('enabled',false,'scopes',array['internal','inbound','outbound'],'notice_enabled',true,'purpose','','information_reference','','retention_days',30,'quota_bytes',1073741824,'max_duration_seconds',3600)||p_policy);
p.organization_id=p_organization_id;p.revision=gen_random_uuid();p.status='pending';p.error=null;p.updated_at=clock_timestamp();p.updated_by=auth.uid();
if p.notice_prompt_id is not null and not exists(select 1 from public.pbx_audio_prompts where id=p.notice_prompt_id and organization_id=p_organization_id and status='uploaded') then raise exception 'Invalid notice prompt';end if;
if p.enabled and p.notice_enabled and p.notice_prompt_id is null then raise exception 'Recording notice prompt required';end if;
if p.enabled and (p_acknowledged is distinct from true or nullif(btrim(p.purpose),'') is null or p.legal_basis is null or nullif(btrim(p.information_reference),'') is null or not exists(select 1 from public.pbx_agents a where a.organization_id=p_organization_id and private.pbx_recording_ready(a.id))) then raise exception 'Recording activation requirements not met';end if;
insert into public.pbx_recording_policies select p.* on conflict(organization_id) do update set revision=excluded.revision,enabled=excluded.enabled,scopes=excluded.scopes,notice_enabled=excluded.notice_enabled,notice_prompt_id=excluded.notice_prompt_id,purpose=excluded.purpose,legal_basis=excluded.legal_basis,information_reference=excluded.information_reference,retention_days=excluded.retention_days,quota_bytes=excluded.quota_bytes,max_duration_seconds=excluded.max_duration_seconds,status='pending',error=null,updated_at=excluded.updated_at,updated_by=excluded.updated_by;
insert into private.pbx_recording_policy_versions values(p.revision,p.organization_id,to_jsonb(p),p.updated_at);return to_jsonb(p)||jsonb_build_object('runtime_ready',exists(select 1 from public.pbx_agents a where a.organization_id=p_organization_id and private.pbx_recording_ready(a.id)));end;$function$;
CREATE OR REPLACE FUNCTION private.pbx_poll_recording_policy(p_agent_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$select to_jsonb(p)||jsonb_build_object('notice_prompt',(select jsonb_build_object('id',x.id,'storage_path',x.storage_path,'sha256',x.sha256,'size_bytes',x.size_bytes,'duration_seconds',x.duration_seconds) from public.pbx_audio_prompts x where x.id=p.notice_prompt_id and x.organization_id=p.organization_id and x.status='uploaded')) from public.pbx_recording_policies p join public.pbx_agents a on a.organization_id=p.organization_id where a.id=p_agent_id and private.pbx_recording_ready(a.id);$function$;
CREATE OR REPLACE FUNCTION private.pbx_prepare_recording_upload(p_agent_id uuid, p_record jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare a public.pbx_agents%rowtype;c public.pbx_call_logs%rowtype;v private.pbx_recording_policy_versions%rowtype;r public.pbx_call_recordings%rowtype;old public.pbx_call_recordings%rowtype;begin
select * into a from public.pbx_agents where id=p_agent_id;if not found or not private.pbx_recording_ready(a.id) then raise exception 'Agent not ready';end if;
perform 1 from public.organizations where id=a.organization_id for update;
select * into c from public.pbx_call_logs where ((p_record->>'call_log_id') is null or id=(p_record->>'call_log_id')::uuid) and organization_id=a.organization_id and agent_id=a.id and event_id=p_record->>'event_id';if not found or c.direction is distinct from p_record->>'scope' or c.answered_at is null or c.disposition<>'ANSWERED' then raise exception 'Invalid exact call attribution';end if;
select * into v from private.pbx_recording_policy_versions where revision=(p_record->>'policy_revision')::uuid and organization_id=a.organization_id;
if not found or (v.policy->>'enabled')::boolean is distinct from true or not (v.policy->'scopes' ? c.direction) or c.started_at<v.created_at or c.ended_at>now()+interval '5 seconds' or exists(select 1 from private.pbx_recording_policy_versions newer where newer.organization_id=v.organization_id and newer.created_at>v.created_at and newer.created_at<=c.started_at) then raise exception 'Invalid recording policy';end if;
r.id=gen_random_uuid();r.organization_id=a.organization_id;r.agent_id=a.id;r.call_log_id=c.id;r.event_id=c.event_id;r.policy_revision=v.revision;r.scope=c.direction;r.size_bytes=(p_record->>'size_bytes')::bigint;r.sha256=p_record->>'sha256';r.duration_seconds=(p_record->>'duration_seconds')::numeric;r.expires_at=c.ended_at+make_interval(days=>(v.policy->>'retention_days')::int);r.storage_path=a.organization_id::text||'/'||r.id::text||'.wav';r.status='uploading';r.created_at=now();
if r.expires_at<=now() or r.duration_seconds is null or r.duration_seconds<=0 or r.duration_seconds>least((v.policy->>'max_duration_seconds')::int,c.duration_seconds) then raise exception 'Invalid recording duration or expiry';end if;
select * into old from public.pbx_call_recordings where agent_id=a.id and event_id=c.event_id and scope=c.direction;
if found then if old.call_log_id is distinct from r.call_log_id or old.policy_revision is distinct from r.policy_revision or old.size_bytes is distinct from r.size_bytes or old.sha256 is distinct from r.sha256 or old.duration_seconds is distinct from r.duration_seconds or old.status not in ('uploading','ready') then raise exception 'Recording conflict';end if;return to_jsonb(old);end if;
if coalesce((select sum(size_bytes) from public.pbx_call_recordings where organization_id=a.organization_id and status<>'deleted'),0)+r.size_bytes>least((v.policy->>'quota_bytes')::bigint,coalesce((select quota_bytes from public.pbx_recording_policies where organization_id=a.organization_id),(v.policy->>'quota_bytes')::bigint)) then raise exception 'Recording quota exceeded';end if;
insert into public.pbx_call_recordings select r.*;return to_jsonb(r);end;$function$;
CREATE OR REPLACE FUNCTION private.pbx_finish_recording_upload(p_agent_id uuid, p_recording_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin
if not private.pbx_recording_ready(p_agent_id) then return false;end if;
update public.pbx_call_recordings r set status='ready' from public.pbx_agents a where a.id=p_agent_id and r.agent_id=a.id and r.organization_id=a.organization_id and r.id=p_recording_id and r.status='uploading' and r.expires_at>now() and exists(select 1 from storage.objects o where o.bucket_id='pbx-call-recordings' and o.name=r.storage_path and o.metadata->>'size'=r.size_bytes::text);return found;end;$function$;
CREATE OR REPLACE FUNCTION private.pbx_authorize_recording_playback(p_recording_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$select jsonb_build_object('path',storage_path,'expires_at',expires_at) from public.pbx_call_recordings r where id=p_recording_id and status='ready' and expires_at>now() and private.pbx_recording_permission(r.organization_id,'pbx.recordings.view');$function$;
CREATE OR REPLACE FUNCTION private.pbx_claim_recording_purge(p_agent_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; platform_worker boolean; result jsonb;
begin
 select a.organization_id,(private.is_platform_organization(a.organization_id) and a.protocol_version=2 and a.profile_id is null)
 into org,platform_worker from public.pbx_agents a where a.id=p_agent_id and private.pbx_agent_runtime_ready(a.id) and
  ((private.is_platform_organization(a.organization_id) and a.protocol_version=2 and a.profile_id is null) or private.pbx_recording_ready(a.id));
 if org is null then return '[]'::jsonb;end if;
 with jobs as (
  select id from public.pbx_call_recordings
  where (platform_worker or (organization_id=org and agent_id=p_agent_id))
   and expires_at<=now() and status in ('uploading','ready','purging')
  order by expires_at limit 10 for update skip locked
 ), claimed as (
  update public.pbx_call_recordings r set status='purging' from jobs
  where r.id=jobs.id returning r.id,r.organization_id,r.storage_path
 ) select coalesce(jsonb_agg(claimed),'[]'::jsonb) into result from claimed;
 return result;
end;$function$;
CREATE OR REPLACE FUNCTION private.pbx_finish_recording_purge(p_agent_id uuid, p_recording_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not private.pbx_agent_runtime_ready(p_agent_id) then return false;end if;
 update public.pbx_call_recordings r set status='deleted' from public.pbx_agents a
 where a.id=p_agent_id and (
  (r.organization_id=a.organization_id and r.agent_id=a.id and private.pbx_recording_ready(a.id)) or
  (private.is_platform_organization(a.organization_id) and a.protocol_version=2 and a.profile_id is null))
 and r.id=p_recording_id and r.status='purging' and r.expires_at<=now()
 and not exists(select 1 from storage.objects o where o.bucket_id='pbx-call-recordings' and o.name=r.storage_path);
 return found;
end;$function$;
alter table storage.objects add column metadata jsonb;
-- Configuração anterior à migration: precisa continuar exatamente igual.
insert into public.pbx_recording_policies (organization_id, revision, enabled, scopes, notice_enabled, purpose, legal_basis, information_reference, retention_days, quota_bytes, max_duration_seconds, status)
values ('10000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', false, '{inbound}', false, 'Qualidade', null, '', 90, 10737418240, 7200, 'applied');
