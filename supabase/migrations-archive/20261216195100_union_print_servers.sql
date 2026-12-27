begin;
alter table public.union_print_jobs add column dispatch_id uuid;
create unique index union_print_jobs_dispatch_id_idx on public.union_print_jobs(dispatch_id) where dispatch_id is not null;
create table public.union_print_servers (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 name text not null check(char_length(btrim(name)) between 1 and 100),
 token_hash text not null check(token_hash ~ '^[a-f0-9]{64}$'),
 realtime_user_id uuid references auth.users(id) on delete set null,
 enabled boolean not null default true,
 last_seen_at timestamptz,
 printers jsonb not null default '[]' check(jsonb_typeof(printers)='array' and jsonb_array_length(printers)<=30 and octet_length(printers::text)<=12000),
 created_at timestamptz not null default now()
);
create index union_print_servers_org_idx on public.union_print_servers(organization_id,enabled,name);
create table private.union_print_dispatch (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 server_id uuid not null references public.union_print_servers(id) on delete cascade,
 user_id uuid not null,
 printer text not null check(char_length(printer) between 1 and 160),
 width_mm numeric not null check(width_mm between 10 and 210),
 height_mm numeric not null check(height_mm between 10 and 297),
 pages jsonb not null check(jsonb_typeof(pages)='array' and jsonb_array_length(pages)<=30 and octet_length(pages::text)<=2097152),
 status text not null default 'pending' check(status in ('pending','processing','submitted','error','uncertain','expired')),
 created_at timestamptz not null default now(),
 claimed_at timestamptz,
 completed_at timestamptz
);
create index union_print_dispatch_claim_idx on private.union_print_dispatch(server_id,status,created_at,id);
alter table public.union_print_servers enable row level security;
alter table private.union_print_dispatch enable row level security;
revoke all on public.union_print_servers,private.union_print_dispatch from public,anon,authenticated;
grant select(id,organization_id,name,enabled,last_seen_at,printers,created_at) on public.union_print_servers to authenticated;
grant insert(organization_id,name,token_hash) on public.union_print_servers to authenticated;
grant update(enabled,name,token_hash) on public.union_print_servers to authenticated;
create policy print_server_read on public.union_print_servers for select to authenticated using (private.can_manage_own_operation_config(organization_id,'documents','documents.print'));
create policy print_server_create on public.union_print_servers for insert to authenticated with check (private.can_manage_own_operation_config(organization_id,'documents','documents.print') and private.can_manage_own_operation_config(organization_id,'documents','documents.create'));
create policy print_server_update on public.union_print_servers for update to authenticated using (private.can_manage_own_operation_config(organization_id,'documents','documents.edit')) with check(private.can_manage_own_operation_config(organization_id,'documents','documents.edit'));
create trigger print_server_org_immutable before update of organization_id on public.union_print_servers for each row execute function private.prevent_organization_id_change();
create function private.clear_union_print_server_binding() returns trigger language plpgsql set search_path='' as $$
begin if new.token_hash is distinct from old.token_hash or not new.enabled then new.realtime_user_id:=null;new.last_seen_at:=null;new.printers:='[]'::jsonb; end if; return new;end;$$;
create trigger print_server_clear_binding before update of token_hash,enabled on public.union_print_servers for each row execute function private.clear_union_print_server_binding();

create function public.bind_union_print_server(p_server_id uuid,p_token text,p_printers jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' or p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid credentials';end if;
 if jsonb_typeof(p_printers) is distinct from 'array' or jsonb_array_length(p_printers)>30 or octet_length(p_printers::text)>12000 or exists(select 1 from jsonb_array_elements(p_printers) x where jsonb_typeof(x)<>'string' or char_length(x#>>'{}') not between 1 and 160) then raise exception 'Invalid printers';end if;
 update public.union_print_servers s set realtime_user_id=auth.uid(),last_seen_at=clock_timestamp(),printers=p_printers
 where s.id=p_server_id and s.enabled and s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') and (s.realtime_user_id is null or s.realtime_user_id=auth.uid()) returning s.id into result;
 if result is null then raise exception 'Invalid or already bound server';end if;
 return result;
end;$$;
create function private.can_receive_union_print_wake(p_topic text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.union_print_servers s where s.realtime_user_id=auth.uid() and s.enabled and p_topic='union-print-crm:'||s.id::text)
$$;
revoke all on function private.can_receive_union_print_wake(text) from public,anon,authenticated;
grant execute on function private.can_receive_union_print_wake(text) to authenticated;
create policy union_print_server_receive on realtime.messages for select to authenticated using(extension='broadcast' and private.can_receive_union_print_wake(realtime.topic()));

create function public.queue_union_print_dispatch(p_organization_id uuid,p_server_id uuid,p_printer text,p_width_mm numeric,p_height_mm numeric,p_pages jsonb,p_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; s public.union_print_servers%rowtype;
begin
 if auth.uid() is null or not private.can_manage_own_operation_config(p_organization_id,'documents','documents.print') then raise exception 'Print permission required';end if;
 select * into s from public.union_print_servers x where x.id=p_server_id and x.organization_id=p_organization_id and x.enabled for share;
 if not found or not (s.printers ? p_printer) then raise exception 'Printer unavailable';end if;
 if s.last_seen_at is null or s.last_seen_at<clock_timestamp()-interval '7 minutes' then raise exception 'Print server offline';end if;
 if p_request_id is null or not exists(select 1 from public.union_print_jobs h where h.dispatch_id=p_request_id and h.organization_id=p_organization_id and h.user_id=auth.uid()) or jsonb_typeof(p_pages) is distinct from 'array' or jsonb_array_length(p_pages) not between 1 and 30 or octet_length(p_pages::text)>2097152 or exists(select 1 from jsonb_array_elements(p_pages) x where jsonb_typeof(x)<>'string' or (x#>>'{}') !~ '^[A-Za-z0-9+/=]+$') then raise exception 'Invalid print payload';end if;
 -- serialize submissions for quota and prevent unbounded backlog
 perform pg_advisory_xact_lock(hashtextextended(p_server_id::text,0));
 select d.id into v_id from private.union_print_dispatch d where d.id=p_request_id and d.organization_id=p_organization_id and d.user_id=auth.uid() and d.server_id=p_server_id;
 if v_id is not null then return v_id;end if;
 if (select count(*) from private.union_print_dispatch d where d.server_id=p_server_id and d.status in ('pending','processing'))>=30 then raise exception 'Print queue full';end if;
 insert into private.union_print_dispatch(id,organization_id,server_id,user_id,printer,width_mm,height_mm,pages) values(p_request_id,p_organization_id,p_server_id,auth.uid(),p_printer,p_width_mm,p_height_mm,p_pages) returning id into v_id;
 begin perform realtime.send('{}'::jsonb,'wake','union-print-crm:'||p_server_id::text,true);exception when others then raise warning 'Print wake unavailable; durable job retained';end;
 return v_id;
end;$$;

create function public.claim_union_print_dispatch(p_server_id uuid,p_token text)
returns table(job_id uuid,printer text,width_mm numeric,height_mm numeric,pages jsonb) language plpgsql security definer set search_path='' as $$
declare j private.union_print_dispatch%rowtype;
begin
 if auth.uid() is null or not exists(select 1 from public.union_print_servers s where s.id=p_server_id and s.enabled and s.realtime_user_id=auth.uid() and s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')) then raise exception 'Invalid print server credentials';end if;
 update public.union_print_servers s set last_seen_at=clock_timestamp() where s.id=p_server_id and (s.last_seen_at is null or s.last_seen_at<clock_timestamp()-interval '4 minutes');
 update private.union_print_dispatch d set status='uncertain',pages='[]',completed_at=clock_timestamp() where d.server_id=p_server_id and d.status='processing' and d.claimed_at<clock_timestamp()-interval '5 minutes';
 update private.union_print_dispatch d set status='expired',pages='[]',completed_at=clock_timestamp() where d.server_id=p_server_id and d.status='pending' and d.created_at<clock_timestamp()-interval '15 minutes';
 select * into j from private.union_print_dispatch d where d.server_id=p_server_id and d.status='pending' order by d.created_at,d.id for update skip locked limit 1;
 if not found then return;end if;
 update private.union_print_dispatch d set status='processing',claimed_at=clock_timestamp() where d.id=j.id;
 return query select j.id,j.printer,j.width_mm,j.height_mm,j.pages;
end;$$;
create function public.complete_union_print_dispatch(p_server_id uuid,p_token text,p_job_id uuid,p_success boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.union_print_servers s where s.id=p_server_id and s.enabled and s.realtime_user_id=auth.uid() and s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')) then raise exception 'Invalid print server credentials';end if;
 update private.union_print_dispatch d set status=case when p_success then 'submitted' else 'uncertain' end,pages='[]',completed_at=clock_timestamp() where d.id=p_job_id and d.server_id=p_server_id and d.status='processing';
 return found;
end;$$;
create function public.get_union_print_dispatch_status(p_organization_id uuid,p_job_id uuid)
returns text language sql stable security definer set search_path='' as $$
 select d.status from private.union_print_dispatch d where d.id=p_job_id and d.organization_id=p_organization_id and auth.uid() is not null and private.can_manage_own_operation_config(p_organization_id,'documents','documents.print') and (d.user_id=auth.uid() or private.can_manage_own_operation_config(p_organization_id,'documents','documents.view'))
$$;
revoke all on function public.bind_union_print_server(uuid,text,jsonb),public.queue_union_print_dispatch(uuid,uuid,text,numeric,numeric,jsonb,uuid),public.claim_union_print_dispatch(uuid,text),public.complete_union_print_dispatch(uuid,text,uuid,boolean),public.get_union_print_dispatch_status(uuid,uuid) from public,anon,authenticated;
grant execute on function public.bind_union_print_server(uuid,text,jsonb),public.queue_union_print_dispatch(uuid,uuid,text,numeric,numeric,jsonb,uuid),public.claim_union_print_dispatch(uuid,text),public.complete_union_print_dispatch(uuid,text,uuid,boolean),public.get_union_print_dispatch_status(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
