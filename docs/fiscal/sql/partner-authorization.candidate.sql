-- Candidate: review/apply using the migration workflow before enabling registration.
-- Service role only. No secret values are returned to browsers.
begin;
create table private.fiscal_partner_credentials(
 id uuid primary key default gen_random_uuid(),
 binding_id uuid not null references public.fiscal_organization_bindings(id) on delete restrict,
 environment integer not null check(environment in(1,2)),
 session_revision bigint not null,
 actor_id uuid not null,
 grant_id uuid unique,
 secret_id uuid unique,
 created_at timestamptz not null default now(),
 unique(binding_id,environment,session_revision),
 check ((grant_id is null)=(secret_id is null))
);
alter table private.fiscal_partner_credentials enable row level security;
revoke all on private.fiscal_partner_credentials from public,anon,authenticated;
create function private.fiscal_partner_reserve(p_binding uuid,p_environment integer,p_revision bigint,p_actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare slot uuid;
begin
 if not exists(select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id join public.profiles p on p.id=m.user_id where m.user_id=p_actor and m.status='active' and o.status='active' and p.is_active and o.settings->>'is_platform_operator'='true') then raise exception 'actor unavailable'; end if;
 if not exists(select 1 from public.fiscal_organization_bindings b join public.fiscal_provider_accounts a on a.id=b.account_id where b.id=p_binding and b.is_enabled and a.is_active and a.session_revision=p_revision) then raise exception 'binding unavailable'; end if;
 insert into private.fiscal_partner_credentials(binding_id,environment,session_revision,actor_id) values(p_binding,p_environment,p_revision,p_actor) returning id into slot;
 return slot;
end $$;
create function private.fiscal_partner_complete(p_slot uuid,p_grant uuid,p_token text)
returns boolean language plpgsql security definer set search_path='' as $$
declare r private.fiscal_partner_credentials%rowtype; sid uuid;
begin
 if p_grant is null or p_token is null or length(p_token) not between 1 and 8192 or p_token ~ '[[:space:]]' then raise exception 'invalid grant'; end if;
 select * into r from private.fiscal_partner_credentials where id=p_slot and grant_id is null for update;
 if not found then return false; end if;
 sid:=vault.create_secret(p_token,'fiscal-partner-'||r.id::text,'Fiscontrole partner credential');
 update private.fiscal_partner_credentials set grant_id=p_grant,secret_id=sid where id=r.id;
 return true;
end $$;
create function private.fiscal_partner_read(p_binding uuid,p_environment integer,p_revision bigint)
returns text language sql stable security definer set search_path='' as $$
 select s.decrypted_secret from private.fiscal_partner_credentials c
 join public.fiscal_organization_bindings b on b.id=c.binding_id and b.is_enabled
 join public.fiscal_provider_accounts a on a.id=b.account_id and a.is_active and a.session_revision=c.session_revision
 join vault.decrypted_secrets s on s.id=c.secret_id and s.name='fiscal-partner-'||c.id::text
 where c.binding_id=p_binding and c.environment=p_environment and c.session_revision=p_revision
$$;
create function public.fiscal_partner_reserve(p_binding uuid,p_environment integer,p_revision bigint,p_actor uuid) returns uuid language sql security invoker set search_path='' as $$ select private.fiscal_partner_reserve(p_binding,p_environment,p_revision,p_actor) $$;
create function public.fiscal_partner_complete(p_slot uuid,p_grant uuid,p_token text) returns boolean language sql security invoker set search_path='' as $$ select private.fiscal_partner_complete(p_slot,p_grant,p_token) $$;
create function public.fiscal_partner_read(p_binding uuid,p_environment integer,p_revision bigint) returns text language sql stable security invoker set search_path='' as $$ select private.fiscal_partner_read(p_binding,p_environment,p_revision) $$;
revoke all on function private.fiscal_partner_reserve(uuid,integer,bigint,uuid),private.fiscal_partner_complete(uuid,uuid,text),private.fiscal_partner_read(uuid,integer,bigint),public.fiscal_partner_reserve(uuid,integer,bigint,uuid),public.fiscal_partner_complete(uuid,uuid,text),public.fiscal_partner_read(uuid,integer,bigint) from public,anon,authenticated;
grant execute on function private.fiscal_partner_reserve(uuid,integer,bigint,uuid),private.fiscal_partner_complete(uuid,uuid,text),private.fiscal_partner_read(uuid,integer,bigint),public.fiscal_partner_reserve(uuid,integer,bigint,uuid),public.fiscal_partner_complete(uuid,uuid,text),public.fiscal_partner_read(uuid,integer,bigint) to service_role;
commit;
