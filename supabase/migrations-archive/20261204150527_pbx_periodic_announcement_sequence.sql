begin;
alter table public.pbx_queue_reception add column periodic_enabled boolean not null default true,
 add column periodic_sequence text[] not null default array['periodic']::text[],
 add constraint pbx_periodic_sequence_valid check(cardinality(periodic_sequence) between 1 and 2 and array_position(periodic_sequence,null) is null and periodic_sequence <@ array['periodic','wait']::text[] and (cardinality(periodic_sequence)=1 or periodic_sequence[1]<>periodic_sequence[2]));
alter table public.pbx_agents add column queue_periodic_ready_at timestamptz;
create function private.pbx_queue_periodic_ready(p_org uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.pbx_has_permission(p_org,'pbx.manage') and exists(select 1 from public.pbx_agents where organization_id=p_org and enabled and queue_periodic_ready_at>now()-interval '180 seconds');
$$;
create function public.pbx_queue_periodic_ready(p_org uuid) returns boolean language sql stable security invoker set search_path='' as $$ select private.pbx_queue_periodic_ready(p_org); $$;
create function private.pbx_save_queue_periodic_reception(p_org uuid,p_queue uuid,p_enabled boolean,p_voice text,p_welcome uuid,p_interval integer,p_periodic boolean,p_sequence text[]) returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.pbx_has_permission(p_org,'pbx.manage') then raise exception 'Sem permissao PABX.' using errcode='42501';end if;
 if p_periodic is null or p_sequence is null or cardinality(p_sequence) not between 1 and 2 or array_position(p_sequence,null) is not null or not(p_sequence <@ array['periodic','wait']::text[]) or (cardinality(p_sequence)=2 and p_sequence[1]=p_sequence[2]) then raise exception 'Sequencia de avisos invalida.' using errcode='23514';end if;
 if 'wait'=any(p_sequence) and not exists(select 1 from storage.objects where bucket_id='pbx-queue-previews' and name=p_org::text||'/wait_'||p_voice||'.wav') then raise exception 'Aviso ainda nao disponibilizado nesta empresa.' using errcode='23514';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p_org::text,0));
 if not private.pbx_queue_periodic_ready(p_org) then raise exception 'Aguarde a atualizacao do agente para alterar o aviso periodico.' using errcode='23514';end if;
 perform private.pbx_save_queue_reception(p_org,p_queue,p_enabled,p_voice,p_welcome,p_interval);
 update public.pbx_queue_reception set periodic_enabled=p_periodic,periodic_sequence=p_sequence where organization_id=p_org and queue_id=p_queue;
end;
$$;
create function public.pbx_save_queue_periodic_reception(p_org uuid,p_queue uuid,p_enabled boolean,p_voice text,p_welcome uuid,p_interval integer,p_periodic boolean,p_sequence text[]) returns void language sql security invoker set search_path='' as $$ select private.pbx_save_queue_periodic_reception(p_org,p_queue,p_enabled,p_voice,p_welcome,p_interval,p_periodic,p_sequence); $$;
revoke all on function private.pbx_queue_periodic_ready(uuid),public.pbx_queue_periodic_ready(uuid),private.pbx_save_queue_periodic_reception(uuid,uuid,boolean,text,uuid,integer,boolean,text[]),public.pbx_save_queue_periodic_reception(uuid,uuid,boolean,text,uuid,integer,boolean,text[]) from public,anon,authenticated;
grant execute on function private.pbx_queue_periodic_ready(uuid),public.pbx_queue_periodic_ready(uuid),private.pbx_save_queue_periodic_reception(uuid,uuid,boolean,text,uuid,integer,boolean,text[]),public.pbx_save_queue_periodic_reception(uuid,uuid,boolean,text,uuid,integer,boolean,text[]) to authenticated;
-- Tenant-scoped previews from the signed agent, never tenant-uploaded files.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('pbx-queue-previews','pbx-queue-previews',false,1000000,array['audio/wav']);
create function private.pbx_queue_preview_access(p_name text) returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 if p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(periodic|wait)_(feminino|masculino)\.wav$' then return false;end if;
 return private.pbx_has_permission(split_part(p_name,'/',1)::uuid,'pbx.view');
end;$$;
revoke all on function private.pbx_queue_preview_access(text) from public,anon,authenticated;
grant execute on function private.pbx_queue_preview_access(text) to authenticated;
create policy pbx_queue_preview_read on storage.objects for select to authenticated using(bucket_id='pbx-queue-previews' and private.pbx_queue_preview_access(name));
create policy pbx_queue_preview_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'pbx-queue-previews' or private.pbx_queue_preview_access(name));
create policy pbx_queue_preview_anon_guard on storage.objects as restrictive for select to anon using(bucket_id<>'pbx-queue-previews');
create policy pbx_queue_preview_insert_guard on storage.objects as restrictive for insert to anon,authenticated with check(bucket_id<>'pbx-queue-previews');
create policy pbx_queue_preview_update_guard on storage.objects as restrictive for update to anon,authenticated using(bucket_id<>'pbx-queue-previews') with check(bucket_id<>'pbx-queue-previews');
create policy pbx_queue_preview_delete_guard on storage.objects as restrictive for delete to anon,authenticated using(bucket_id<>'pbx-queue-previews');
commit;
