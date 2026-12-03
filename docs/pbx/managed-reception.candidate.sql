-- Candidate migration: validate in a disposable database before promoting
-- to supabase/migrations. No existing queue receives a setting by default.
begin;
create table public.pbx_reception_audio (
 prompt_id uuid primary key references public.pbx_audio_prompts(id) on delete restrict,
 organization_id uuid not null references public.organizations(id),
 granted_by uuid not null,
 granted_at timestamptz not null default now()
);
create index pbx_reception_audio_org_idx on public.pbx_reception_audio(organization_id);
create table public.pbx_queue_reception (
 queue_id uuid primary key references public.pbx_queues(id) on delete cascade,
 organization_id uuid not null references public.organizations(id),
 enabled boolean not null,
 voice text not null check (voice in ('feminino','masculino')),
 welcome_id uuid references public.pbx_reception_audio(prompt_id) on delete restrict,
 interval_seconds integer not null check(interval_seconds between 15 and 120),
 updated_at timestamptz not null default now(),
 updated_by uuid not null,
 check (enabled or welcome_id is null)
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
create function private.pbx_publish_reception_audio(p_org uuid,p_prompt uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.pbx_can_publish_reception_audio(p_org) then
  raise exception 'Somente a Union World pode liberar audios de recepcao.' using errcode='42501';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p_org::text,0));
 if not private.pbx_prompt_object_ready(p_prompt,p_org) then
  raise exception 'Audio nao pertence a empresa ou ainda nao esta pronto.' using errcode='23514';
 end if;
 -- Grants are immutable; a new recording uses a new prompt ID. Revocation
 -- requires an explicit audited operation and safe replacement of references.
 insert into public.pbx_reception_audio(prompt_id,organization_id,granted_by)
 values(p_prompt,p_org,auth.uid())
 on conflict(prompt_id) do nothing;
 if not exists(select 1 from public.pbx_reception_audio where prompt_id=p_prompt
  and organization_id=p_org) then
  raise exception 'Audio ja liberado com outra classificacao.' using errcode='23514';
 end if;
end;
$$;
create function public.pbx_publish_reception_audio(p_org uuid,p_prompt uuid)
returns void language sql security invoker set search_path='' as $$
 select private.pbx_publish_reception_audio(p_org,p_prompt);
$$;
create function private.pbx_save_queue_reception(p_org uuid,p_queue uuid,p_enabled boolean,
 p_voice text,p_welcome uuid,p_interval integer)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.pbx_has_permission(p_org,'pbx.manage') then
  raise exception 'Sem permissao PABX.' using errcode='42501';
 end if;
 if p_enabled is null or p_interval is null or p_interval not between 15 and 120
  or p_voice is null or p_voice not in ('feminino','masculino')
  or (not p_enabled and p_welcome is not null) then
  raise exception 'Recepcao invalida.' using errcode='23514';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p_org::text,0));
 perform 1 from public.pbx_queues where id=p_queue and organization_id=p_org for update;
 if not found then raise exception 'Fila de outra empresa.' using errcode='42501'; end if;
 if p_welcome is not null and (
   not exists(select 1 from public.pbx_reception_audio a where a.prompt_id=p_welcome and a.organization_id=p_org)
   or not private.pbx_prompt_object_ready(p_welcome,p_org)) then
   raise exception 'Saudacao nao liberada pela Union World para esta empresa.' using errcode='42501';
 end if;
 insert into public.pbx_queue_reception(queue_id,organization_id,enabled,voice,welcome_id,interval_seconds,updated_by)
 values(p_queue,p_org,p_enabled,p_voice,p_welcome,p_interval,auth.uid())
 on conflict(queue_id) do update set enabled=excluded.enabled,voice=excluded.voice,welcome_id=excluded.welcome_id,
 interval_seconds=excluded.interval_seconds,updated_by=excluded.updated_by,updated_at=clock_timestamp();
 update public.pbx_queues set provisioning_status='pending',last_error=null,updated_at=clock_timestamp()
 where id=p_queue and organization_id=p_org;
end;
$$;
create function public.pbx_save_queue_reception(p_org uuid,p_queue uuid,p_enabled boolean,
 p_voice text,p_welcome uuid,p_interval integer)
returns void language sql security invoker set search_path='' as $$
 select private.pbx_save_queue_reception(p_org,p_queue,p_enabled,p_voice,p_welcome,p_interval);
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

-- Fixed voice samples, not a general catalog. Private, immutable, two paths.
create function private.pbx_voice_preview_access(p_name text,p_write boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and p_name in ('boas_vindas_feminino.wav','boas_vindas_masculino.wav')
 and exists(select 1 from public.organization_members m
 where m.user_id=auth.uid() and m.status='active'
 and (case when p_write then private.is_platform_organization(m.organization_id)
   and private.pbx_has_permission(m.organization_id,'pbx.manage')
   else private.pbx_has_permission(m.organization_id,'pbx.view') end));
$$;
revoke all on function private.pbx_voice_preview_access(text,boolean) from public,anon,authenticated;
grant execute on function private.pbx_voice_preview_access(text,boolean) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('pbx-voice-previews','pbx-voice-previews',false,1000000,array['audio/wav'])
 on conflict(id) do update set public=false,file_size_limit=1000000,allowed_mime_types=array['audio/wav'];
create policy pbx_voice_preview_read on storage.objects for select to authenticated
 using(bucket_id='pbx-voice-previews' and private.pbx_voice_preview_access(name,false));
create policy pbx_voice_preview_read_guard on storage.objects as restrictive for select to authenticated
 using(bucket_id<>'pbx-voice-previews' or private.pbx_voice_preview_access(name,false));
create policy pbx_voice_preview_insert on storage.objects for insert to authenticated
 with check(bucket_id='pbx-voice-previews' and private.pbx_voice_preview_access(name,true));
create policy pbx_voice_preview_insert_guard on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'pbx-voice-previews' or private.pbx_voice_preview_access(name,true));
create policy pbx_voice_preview_no_update on storage.objects as restrictive for update to authenticated
 using(bucket_id<>'pbx-voice-previews') with check(bucket_id<>'pbx-voice-previews');
create policy pbx_voice_preview_no_delete on storage.objects as restrictive for delete to authenticated
 using(bucket_id<>'pbx-voice-previews');
-- Protect even against unrelated anon policies.
create policy pbx_voice_preview_anon_read on storage.objects as restrictive for select to anon using(bucket_id<>'pbx-voice-previews');
create policy pbx_voice_preview_anon_insert on storage.objects as restrictive for insert to anon with check(bucket_id<>'pbx-voice-previews');
create policy pbx_voice_preview_anon_update on storage.objects as restrictive for update to anon using(bucket_id<>'pbx-voice-previews') with check(bucket_id<>'pbx-voice-previews');
create policy pbx_voice_preview_anon_delete on storage.objects as restrictive for delete to anon using(bucket_id<>'pbx-voice-previews');
commit;
