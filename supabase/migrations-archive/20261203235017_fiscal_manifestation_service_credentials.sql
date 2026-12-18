begin;
create table private.fiscal_manifestation_credentials (
 binding_id uuid primary key references public.fiscal_organization_bindings(id) on delete restrict,
 account_id uuid not null references public.fiscal_provider_accounts(id) on delete restrict,
 cnpj text not null check(cnpj ~ '^[0-9]{14}$'),
 session_revision bigint not null,
 secret_id uuid not null unique,
 enabled boolean not null default true,
 verified_at timestamptz not null default now(),
 updated_by uuid not null
);
alter table private.fiscal_manifestation_credentials enable row level security;
revoke all on private.fiscal_manifestation_credentials from public,anon,authenticated,service_role;
create function public.fiscal_manifestation_credential_store(p_binding uuid,p_account uuid,p_revision bigint,p_cnpj text,p_credential text,p_actor uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare sid uuid; existing private.fiscal_manifestation_credentials%rowtype; value jsonb;
begin
 if p_credential is null or length(p_credential)>8192 or p_actor is null then return false; end if;
 value:=p_credential::jsonb;
 if jsonb_typeof(value)<>'object' or coalesce(jsonb_typeof(value->'dominio'),'')<>'string' or coalesce(jsonb_typeof(value->'senha'),'')<>'string' or length(btrim(value->>'dominio')) not between 1 and 250 or length(value->>'senha') not between 1 and 4096 or value-ARRAY['dominio','senha']<>'{}'::jsonb then return false; end if;
 perform 1 from public.fiscal_provider_accounts a where a.id=p_account and a.is_active and a.inventory_verified_at is not null and a.session_revision=p_revision for update;
 if not found then return false; end if;
 perform 1 from public.fiscal_organization_bindings b where b.id=p_binding and b.account_id=p_account and b.cnpj=p_cnpj and b.is_enabled for update;
 if not found then return false; end if;
 select * into existing from private.fiscal_manifestation_credentials where binding_id=p_binding for update;
 if found then
  sid:=existing.secret_id;
  if not exists(select 1 from vault.secrets where id=sid and name='fiscal-manifestation-'||p_binding::text) then return false; end if;
  perform vault.update_secret(sid,p_credential);
 else
  sid:=vault.create_secret(p_credential,'fiscal-manifestation-'||p_binding::text,'Validated fiscal service credential');
 end if;
 insert into private.fiscal_manifestation_credentials(binding_id,account_id,cnpj,session_revision,secret_id,enabled,updated_by)
 values(p_binding,p_account,p_cnpj,p_revision,sid,true,p_actor)
 on conflict(binding_id) do update set account_id=excluded.account_id,cnpj=excluded.cnpj,session_revision=excluded.session_revision,secret_id=excluded.secret_id,enabled=true,verified_at=now(),updated_by=excluded.updated_by;
 return true;
end $$;
create function public.fiscal_manifestation_credential_read(p_binding uuid,p_account uuid,p_revision bigint)
returns jsonb language sql security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('managed',true,'credential',case when c.enabled and c.session_revision=p_revision and a.session_revision=p_revision and a.is_active and a.inventory_verified_at is not null and b.is_enabled and b.account_id=c.account_id and b.cnpj=c.cnpj and c.account_id=p_account then v.decrypted_secret else null end)
 from private.fiscal_manifestation_credentials c join public.fiscal_organization_bindings b on b.id=c.binding_id join public.fiscal_provider_accounts a on a.id=c.account_id left join vault.decrypted_secrets v on v.id=c.secret_id and v.name='fiscal-manifestation-'||c.binding_id::text where c.binding_id=p_binding),jsonb_build_object('managed',false));
$$;
create function public.fiscal_manifestation_credential_disable(p_binding uuid,p_account uuid,p_actor uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 update private.fiscal_manifestation_credentials set enabled=false,updated_by=p_actor where binding_id=p_binding and account_id=p_account returning secret_id into sid;
 if not found then return false; end if;
 perform vault.update_secret(sid,'{}');
 return true;
end $$;
revoke all on function public.fiscal_manifestation_credential_store(uuid,uuid,bigint,text,text,uuid),public.fiscal_manifestation_credential_read(uuid,uuid,bigint),public.fiscal_manifestation_credential_disable(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.fiscal_manifestation_credential_store(uuid,uuid,bigint,text,text,uuid),public.fiscal_manifestation_credential_read(uuid,uuid,bigint),public.fiscal_manifestation_credential_disable(uuid,uuid,uuid) to service_role;
commit;;
