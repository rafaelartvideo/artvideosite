begin;
alter table private.fiscal_partner_credentials add column retired_at timestamptz, add column retired_by uuid, add column retirement_reason text check(retirement_reason in ('expired','revoked','inactive'));
alter table private.fiscal_partner_credentials drop constraint fiscal_partner_credentials_binding_id_environment_session_r_key;
create unique index fiscal_partner_current_slot on private.fiscal_partner_credentials(binding_id,environment,session_revision) where retired_at is null;
create or replace function private.fiscal_partner_read(p_binding uuid,p_environment integer,p_revision bigint)
returns text language sql stable security definer set search_path='' as $$
 select s.decrypted_secret from private.fiscal_partner_credentials c
 join public.fiscal_organization_bindings b on b.id=c.binding_id and b.is_enabled
 join public.fiscal_provider_accounts a on a.id=b.account_id and a.is_active and a.session_revision=c.session_revision
 join vault.decrypted_secrets s on s.id=c.secret_id and s.name='fiscal-partner-'||c.id::text
 where c.binding_id=p_binding and c.environment=p_environment and c.session_revision=p_revision and c.retired_at is null
$$;
create function private.fiscal_partner_current_grant(p_binding uuid,p_environment integer,p_revision bigint)
returns uuid language sql stable security definer set search_path='' as $$
 select c.grant_id from private.fiscal_partner_credentials c join public.fiscal_organization_bindings b on b.id=c.binding_id and b.is_enabled join public.fiscal_provider_accounts a on a.id=b.account_id and a.is_active and a.session_revision=c.session_revision where c.binding_id=p_binding and c.environment=p_environment and c.session_revision=p_revision and c.retired_at is null
$$;
create function private.fiscal_partner_retire(p_binding uuid,p_environment integer,p_revision bigint,p_grant uuid,p_actor uuid,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare r private.fiscal_partner_credentials%rowtype;
begin
 if p_reason is null or p_reason not in ('expired','revoked','inactive') or p_grant is null then return false; end if;
 if not exists(select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id join public.profiles p on p.id=m.user_id where m.user_id=p_actor and m.status='active' and o.status='active' and p.is_active and o.settings->>'is_platform_operator'='true') then return false; end if;
 if not exists(select 1 from public.fiscal_organization_bindings b join public.fiscal_provider_accounts a on a.id=b.account_id where b.id=p_binding and b.is_enabled and a.is_active and a.session_revision=p_revision) then return false; end if;
 select * into r from private.fiscal_partner_credentials where binding_id=p_binding and environment=p_environment and session_revision=p_revision and grant_id=p_grant and retired_at is null for update;
 if not found then return false; end if;
 update private.fiscal_partner_credentials set retired_at=now(),retired_by=p_actor,retirement_reason=p_reason where id=r.id;
 -- Erase the retired secret; retain only its former reference and grant history.
 delete from vault.secrets where id=r.secret_id and name='fiscal-partner-'||r.id::text;
 return true;
end $$;
create function public.fiscal_partner_current_grant(p_binding uuid,p_environment integer,p_revision bigint) returns uuid language sql stable security invoker set search_path='' as $$ select private.fiscal_partner_current_grant(p_binding,p_environment,p_revision) $$;
create function public.fiscal_partner_retire(p_binding uuid,p_environment integer,p_revision bigint,p_grant uuid,p_actor uuid,p_reason text) returns boolean language sql security invoker set search_path='' as $$ select private.fiscal_partner_retire(p_binding,p_environment,p_revision,p_grant,p_actor,p_reason) $$;
revoke all on function private.fiscal_partner_current_grant(uuid,integer,bigint),private.fiscal_partner_retire(uuid,integer,bigint,uuid,uuid,text),public.fiscal_partner_current_grant(uuid,integer,bigint),public.fiscal_partner_retire(uuid,integer,bigint,uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.fiscal_partner_current_grant(uuid,integer,bigint),private.fiscal_partner_retire(uuid,integer,bigint,uuid,uuid,text),public.fiscal_partner_current_grant(uuid,integer,bigint),public.fiscal_partner_retire(uuid,integer,bigint,uuid,uuid,text) to service_role;
commit;