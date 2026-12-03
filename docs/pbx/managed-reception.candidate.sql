-- Candidate migration: validate in a disposable database before promoting
-- to supabase/migrations. No existing queue receives a setting by default.
begin;
create table public.pbx_reception_audio (
 prompt_id uuid primary key references public.pbx_audio_prompts(id) on delete restrict,
 organization_id uuid not null references public.organizations(id),
 kind text not null check (kind in ('standard_welcome','custom_welcome','wait','timeout')),
 voice text not null check (voice in ('feminino','masculino','personalizada')),
 granted_by uuid not null,
 granted_at timestamptz not null default now()
);
create index pbx_reception_audio_org_idx on public.pbx_reception_audio(organization_id);
create table public.pbx_queue_reception (
 queue_id uuid primary key references public.pbx_queues(id) on delete cascade,
 organization_id uuid not null references public.organizations(id),
 enabled boolean not null,
 welcome_id uuid references public.pbx_reception_audio(prompt_id) on delete restrict,
 wait_id uuid references public.pbx_reception_audio(prompt_id) on delete restrict,
 timeout_id uuid references public.pbx_reception_audio(prompt_id) on delete restrict,
 interval_seconds integer not null check(interval_seconds between 15 and 120),
 updated_at timestamptz not null default now(),
 updated_by uuid not null,
 check (enabled or (welcome_id is null and wait_id is null and timeout_id is null))
);
create index pbx_queue_reception_org_idx on public.pbx_queue_reception(organization_id);
alter table public.pbx_reception_audio enable row level security;
alter table public.pbx_queue_reception enable row level security;
revoke all on public.pbx_reception_audio,public.pbx_queue_reception from public,anon,authenticated;
grant select on public.pbx_reception_audio,public.pbx_queue_reception to authenticated;
grant all on public.pbx_reception_audio,public.pbx_queue_reception to service_role;
create policy pbx_reception_audio_read on public.pbx_reception_audio for select to authenticated
 using(private.pbx_has_permission(organization_id,'pbx.view'));
create policy pbx_queue_reception_read on public.pbx_queue_reception for select to authenticated
 using(private.pbx_has_permission(organization_id,'pbx.view'));

-- Direct membership in an active platform organization AND target PBX rights.
-- A tenant's own role, label or JWT metadata cannot confer this privilege.
create function private.pbx_can_publish_reception_audio(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null
 and private.pbx_has_permission(p_org,'pbx.manage')
 and exists(select 1 from public.organization_members m
   where m.user_id=auth.uid() and m.status='active'
   and private.is_platform_organization(m.organization_id)
   and private.pbx_has_permission(m.organization_id,'pbx.manage'));
$$;
create function public.pbx_can_publish_reception_audio(p_org uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select private.pbx_can_publish_reception_audio(p_org);
$$;
create function private.pbx_publish_reception_audio(p_org uuid,p_prompt uuid,p_kind text,p_voice text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.pbx_can_publish_reception_audio(p_org) then
  raise exception 'Somente a Union World pode liberar audios de recepcao.' using errcode='42501';
 end if;
 if p_kind is null or p_kind not in ('standard_welcome','custom_welcome','wait','timeout')
  or p_voice is null or p_voice not in ('feminino','masculino','personalizada')
  or (p_kind<>'custom_welcome' and p_voice='personalizada') then
  raise exception 'Classificacao invalida.' using errcode='23514';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p_org::text,0));
 if not private.pbx_prompt_object_ready(p_prompt,p_org) then
  raise exception 'Audio nao pertence a empresa ou ainda nao esta pronto.' using errcode='23514';
 end if;
 -- Grants are immutable; a new recording uses a new prompt ID. Revocation
 -- requires an explicit audited operation and safe replacement of references.
 insert into public.pbx_reception_audio(prompt_id,organization_id,kind,voice,granted_by)
 values(p_prompt,p_org,p_kind,p_voice,auth.uid())
 on conflict(prompt_id) do nothing;
 if not exists(select 1 from public.pbx_reception_audio where prompt_id=p_prompt
  and organization_id=p_org and kind=p_kind and voice=p_voice) then
  raise exception 'Audio ja liberado com outra classificacao.' using errcode='23514';
 end if;
end;
$$;
create function public.pbx_publish_reception_audio(p_org uuid,p_prompt uuid,p_kind text,p_voice text)
returns void language sql security invoker set search_path='' as $$
 select private.pbx_publish_reception_audio(p_org,p_prompt,p_kind,p_voice);
$$;
create function private.pbx_save_queue_reception(p_org uuid,p_queue uuid,p_enabled boolean,
 p_welcome uuid,p_wait uuid,p_timeout uuid,p_interval integer)
returns void language plpgsql security definer set search_path='' as $$
declare selected uuid; purpose text; i integer;
begin
 if not private.pbx_has_permission(p_org,'pbx.manage') then
  raise exception 'Sem permissao PABX.' using errcode='42501';
 end if;
 if p_enabled is null or p_interval is null or p_interval not between 15 and 120
  or (not p_enabled and (p_welcome is not null or p_wait is not null or p_timeout is not null)) then
  raise exception 'Recepcao invalida.' using errcode='23514';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p_org::text,0));
 perform 1 from public.pbx_queues where id=p_queue and organization_id=p_org for update;
 if not found then raise exception 'Fila de outra empresa.' using errcode='42501'; end if;
 for i in 1..3 loop
  selected=(array[p_welcome,p_wait,p_timeout])[i];
  if selected is not null then
   purpose=(array['welcome','wait','timeout'])[i];
   if not exists(select 1 from public.pbx_reception_audio a where a.prompt_id=selected
    and a.organization_id=p_org and
    (a.kind=purpose or (purpose='welcome' and a.kind in ('standard_welcome','custom_welcome'))))
    or not private.pbx_prompt_object_ready(selected,p_org) then
    raise exception 'Audio nao liberado pela Union World para esta finalidade e empresa.' using errcode='42501';
   end if;
  end if;
 end loop;
 insert into public.pbx_queue_reception(queue_id,organization_id,enabled,welcome_id,wait_id,timeout_id,interval_seconds,updated_by)
 values(p_queue,p_org,p_enabled,p_welcome,p_wait,p_timeout,p_interval,auth.uid())
 on conflict(queue_id) do update set enabled=excluded.enabled,welcome_id=excluded.welcome_id,
 wait_id=excluded.wait_id,timeout_id=excluded.timeout_id,interval_seconds=excluded.interval_seconds,
 updated_by=excluded.updated_by,updated_at=clock_timestamp();
 update public.pbx_queues set provisioning_status='pending',last_error=null,updated_at=clock_timestamp()
 where id=p_queue and organization_id=p_org;
end;
$$;
create function public.pbx_save_queue_reception(p_org uuid,p_queue uuid,p_enabled boolean,
 p_welcome uuid,p_wait uuid,p_timeout uuid,p_interval integer)
returns void language sql security invoker set search_path='' as $$
 select private.pbx_save_queue_reception(p_org,p_queue,p_enabled,p_welcome,p_wait,p_timeout,p_interval);
$$;
-- A released asset must not be removed via the old Storage/metadata endpoints.
-- Preserve existing flow deletion guard and tenant isolation.
create or replace function private.pbx_prompt_storage_access(p_name text,p_action text)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.pbx_audio_prompts;
begin
 select * into p from public.pbx_audio_prompts where storage_path=p_name;
 if not found then return false; end if;
 if p_action='read' then return private.pbx_has_permission(p.organization_id,'pbx.view'); end if;
 if p_action not in ('insert','delete') or not private.pbx_has_permission(p.organization_id,'pbx.manage') then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p.organization_id::text,0));
 select * into p from public.pbx_audio_prompts where storage_path=p_name;
 if not found then return false; end if;
 if p_action='insert' then return p.status='pending'; end if;
 return not exists(select 1 from public.pbx_reception_audio a where a.prompt_id=p.id)
 and not exists(select 1 from public.pbx_call_flows f where f.organization_id=p.organization_id and f.enabled
  and (f.config->>'prompt_id'=p.id::text or f.config->>'closed_prompt_id'=p.id::text));
end;
$$;
do $$
declare f record;
begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('public','private') and p.proname in
 ('pbx_can_publish_reception_audio','pbx_publish_reception_audio','pbx_save_queue_reception')
 loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to authenticated',f.signature);
 end loop;
end $$;
commit;
