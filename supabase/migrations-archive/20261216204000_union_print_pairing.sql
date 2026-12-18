begin;
-- Technical Auth accounts are never provisioned as CRM employees.
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path='' as $$
declare default_role_id uuid;
begin
 if new.raw_app_meta_data->>'union_device_type'='print_server' then return new; end if;
 if new.raw_user_meta_data->>'registration_origin' in ('marketplace_buyer','artvideo_customer') then return new; end if;
 select id into default_role_id from public.roles where name='FUNCIONARIO' and is_active=true limit 1;
 insert into public.profiles(id,full_name,email,role_id)
 values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),new.email,default_role_id);
 return new;
end $$;
create table private.union_print_pairings (
 server_id uuid primary key references public.union_print_servers(id) on delete cascade,
 code_hash text not null unique check(code_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz not null,
 reservation uuid
);
alter table private.union_print_pairings enable row level security;
revoke all on private.union_print_pairings from public,anon,authenticated;
-- Disabling/rotating revokes pending credentials and payloads. In-flight work is uncertain, never retried automatically.
create function private.revoke_union_print_pairing() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not new.enabled or new.token_hash is distinct from old.token_hash then
   delete from private.union_print_pairings where server_id=new.id;
   update private.union_print_dispatch set status=case when status='processing' then 'uncertain' else 'expired' end,pages='[]',completed_at=clock_timestamp()
   where server_id=new.id and status in ('pending','processing');
 end if;
 return new;
end $$;
revoke all on function private.revoke_union_print_pairing() from public,anon,authenticated;
create trigger revoke_union_print_pairing after update of token_hash,enabled on public.union_print_servers for each row execute function private.revoke_union_print_pairing();

create function public.issue_union_print_pairing(p_organization_id uuid,p_server_id uuid default null,p_name text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid; code text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''); invalid_hash text:=encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex'); expires timestamptz:=clock_timestamp()+interval '15 minutes';
begin
 if auth.uid() is null or not private.can_manage_own_operation_config(p_organization_id,'documents','documents.print') then raise exception 'Print permission required';end if;
 if p_server_id is null then
  if not private.can_manage_own_operation_config(p_organization_id,'documents','documents.create') or coalesce(char_length(btrim(p_name)),0) not between 1 and 100 then raise exception 'Cannot create server';end if;
  insert into public.union_print_servers(organization_id,name,token_hash) values(p_organization_id,btrim(p_name),invalid_hash) returning id into sid;
 else
  if not private.can_manage_own_operation_config(p_organization_id,'documents','documents.edit') then raise exception 'Cannot edit server';end if;
  update public.union_print_servers set token_hash=invalid_hash where id=p_server_id and organization_id=p_organization_id and enabled returning id into sid;
  if sid is null then raise exception 'Server unavailable';end if;
 end if;
 insert into private.union_print_pairings(server_id,code_hash,expires_at) values(sid,encode(sha256(convert_to(code,'UTF8')),'hex'),expires)
 on conflict(server_id) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at,reservation=null;
 return jsonb_build_object('server_id',sid,'code',code,'expires_at',expires);
end $$;
create function public.reserve_union_print_pairing(p_code text) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid; rid uuid:=gen_random_uuid();
begin
 if p_code is null or p_code !~ '^[a-f0-9]{64}$' then return null;end if;
 update private.union_print_pairings p set reservation=rid
 where p.code_hash=encode(sha256(convert_to(p_code,'UTF8')),'hex') and p.reservation is null and p.expires_at>clock_timestamp()
 and exists(select 1 from public.union_print_servers s where s.id=p.server_id and s.enabled) returning p.server_id into sid;
 if sid is null then return null;end if;
 return jsonb_build_object('server_id',sid,'reservation',rid);
end $$;
create function public.finish_union_print_pairing(p_server_id uuid,p_reservation uuid,p_user_id uuid,p_token_hash text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then return false;end if;
 perform 1 from public.union_print_servers s where s.id=p_server_id and s.enabled for update;
 if not found then return false;end if;
 perform 1 from private.union_print_pairings p where p.server_id=p_server_id and p.reservation=p_reservation and p.expires_at>clock_timestamp() for update;
 if not found then return false;end if;
 if not exists(select 1 from auth.users u where u.id=p_user_id and u.raw_app_meta_data->>'union_device_type'='print_server' and u.raw_app_meta_data->>'union_print_server_id'=p_server_id::text) then return false;end if;
 if exists(select 1 from public.profiles p where p.id=p_user_id) then return false;end if;
 update public.union_print_servers set token_hash=p_token_hash where id=p_server_id;
 update public.union_print_servers set realtime_user_id=p_user_id where id=p_server_id;
 return true;
end $$;
revoke all on function public.issue_union_print_pairing(uuid,uuid,text),public.reserve_union_print_pairing(text),public.finish_union_print_pairing(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.issue_union_print_pairing(uuid,uuid,text) to authenticated;
grant execute on function public.reserve_union_print_pairing(text),public.finish_union_print_pairing(uuid,uuid,uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
