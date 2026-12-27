begin;
-- Organization-scoped secret, inaccessible via Data API. Passwords are never stored in plaintext.
create table private.financial_cancellation_passwords (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 password_hash text not null,
 updated_at timestamptz not null default now(),
 updated_by uuid not null
);
create table private.financial_cancellation_attempts (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 user_id uuid not null,
 failures integer not null default 0,
 window_started_at timestamptz not null default now(),
 primary key(organization_id,user_id)
);
alter table private.financial_cancellation_passwords enable row level security;
alter table private.financial_cancellation_attempts enable row level security;
revoke all on private.financial_cancellation_passwords,private.financial_cancellation_attempts from public,anon,authenticated;

create function public.financial_cancellation_password_status_v1(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.can_access_finance(p_organization_id,'finance.settings.manage') then
  raise exception 'Sem permissão para configurar o Financeiro.' using errcode='42501';
 end if;
 return jsonb_build_object('configured',exists(select 1 from private.financial_cancellation_passwords where organization_id=p_organization_id));
end;$$;

create function public.set_financial_cancellation_password_v1(p_organization_id uuid,p_password text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.can_access_finance(p_organization_id,'finance.settings.manage') then
  raise exception 'Sem permissão para configurar o Financeiro.' using errcode='42501';
 end if;
 if p_password is null or char_length(p_password)<6 or octet_length(p_password)>72 then
  raise exception 'Defina uma senha de 6 a 72 bytes.' using errcode='22023';
 end if;
 insert into private.financial_cancellation_passwords(organization_id,password_hash,updated_by)
 values(p_organization_id,extensions.crypt(p_password,extensions.gen_salt('bf',12)),auth.uid())
 on conflict(organization_id) do update set password_hash=excluded.password_hash,updated_by=excluded.updated_by,updated_at=now();
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id;
 return jsonb_build_object('success',true);
end;$$;

-- Keep the original accounting transaction intact, but remove the unprotected
-- browser-facing path. Other independent business transactions remain unchanged.
revoke all on function public.reverse_financial_settlement(uuid,uuid,text) from public,anon,authenticated;
create function public.cancel_financial_settlement_v1(p_organization_id uuid,p_settlement_id uuid,p_reason text,p_password text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_hash text;
 v_attempt private.financial_cancellation_attempts%rowtype;
 v_entry uuid;
 v_result jsonb;
begin
 if v_user is null or not private.can_access_finance(p_organization_id,'finance.settlements.reverse') then
  raise exception 'Sem permissão para cancelar baixas.' using errcode='42501';
 end if;
 select s.financial_entry_id into v_entry from public.financial_settlements s where s.organization_id=p_organization_id and s.id=p_settlement_id;
 if not found or not private.can_view_financial_entry(p_organization_id,v_entry) then
  raise exception 'Baixa não encontrada ou sem acesso.' using errcode='42501';
 end if;
 if nullif(btrim(coalesce(p_reason,'')),'') is null or char_length(p_reason)>1000 then
  raise exception 'Informe o motivo do cancelamento (até 1000 caracteres).' using errcode='22023';
 end if;
 select password_hash into v_hash from private.financial_cancellation_passwords where organization_id=p_organization_id for share;
 if not found then return jsonb_build_object('success',false,'error','Configure a senha de cancelamento no Financeiro antes de continuar.');end if;
 insert into private.financial_cancellation_attempts(organization_id,user_id) values(p_organization_id,v_user) on conflict do nothing;
 select * into v_attempt from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user for update;
 if v_attempt.window_started_at<=now()-interval '15 minutes' then
  update private.financial_cancellation_attempts set failures=0,window_started_at=now() where organization_id=p_organization_id and user_id=v_user;
  v_attempt.failures:=0;
 end if;
 if v_attempt.failures>=5 then return jsonb_build_object('success',false,'error','Limite de tentativas atingido. Aguarde 15 minutos.');end if;
 if p_password is null or octet_length(p_password)>72 or extensions.crypt(p_password,v_hash) is distinct from v_hash then
  update private.financial_cancellation_attempts set failures=failures+1 where organization_id=p_organization_id and user_id=v_user;
  -- Return a failure, rather than raising, so the attempt counter commits.
  return jsonb_build_object('success',false,'error','Senha de cancelamento incorreta.');
 end if;
 v_result:=public.reverse_financial_settlement(p_organization_id,p_settlement_id,p_reason);
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user;
 return v_result||jsonb_build_object('success',true);
end;$$;
revoke all on function public.financial_cancellation_password_status_v1(uuid),public.set_financial_cancellation_password_v1(uuid,text),public.cancel_financial_settlement_v1(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.financial_cancellation_password_status_v1(uuid),public.set_financial_cancellation_password_v1(uuid,text),public.cancel_financial_settlement_v1(uuid,uuid,text,text) to authenticated;
commit;
