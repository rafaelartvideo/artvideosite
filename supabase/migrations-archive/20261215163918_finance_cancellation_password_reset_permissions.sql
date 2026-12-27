begin;
insert into public.permissions(key,label,description,module_name,sort_order)
values ('finance.cancellation_password.reset','Redefinir senha de cancelamento sem a anterior','Permite redefinir a senha de cancelamento de baixas sem informar a senha atual.','Financeiro — Configurações',3121)
on conflict(key) do nothing;
-- New permission is provisioned by the existing Gestor-only default trigger.
select private.provision_gestor_role_permissions(null,(select id from public.permissions where key='finance.cancellation_password.reset'));

create or replace function public.financial_cancellation_password_status_v1(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.can_access_finance(p_organization_id,'finance.settings.manage') then
  raise exception 'Sem permissão para configurar o Financeiro.' using errcode='42501';
 end if;
 return jsonb_build_object('configured',exists(select 1 from private.financial_cancellation_passwords where organization_id=p_organization_id),
  'can_reset_without_previous',private.can_access_finance(p_organization_id,'finance.cancellation_password.reset'));
end;$$;

create function public.set_financial_cancellation_password_v2(p_organization_id uuid,p_password text,p_previous_password text default null,p_reset_without_previous boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_hash text;
 v_attempt private.financial_cancellation_attempts%rowtype;
begin
 if v_user is null or not private.can_access_finance(p_organization_id,'finance.settings.manage') then
  raise exception 'Sem permissão para configurar o Financeiro.' using errcode='42501';
 end if;
 if p_password is null or p_password !~ '^[0-9]{6,72}$' then
  raise exception 'Use uma senha de 6 a 72 dígitos.' using errcode='22023';
 end if;
 if coalesce(p_reset_without_previous,false) and not private.can_access_finance(p_organization_id,'finance.cancellation_password.reset') then
  raise exception 'Sem permissão para redefinir sem a senha anterior.' using errcode='42501';
 end if;
 -- Serialize first setup and subsequent changes, including calls from old clients.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance-cancellation-password:'||p_organization_id::text,0));
 select password_hash into v_hash from private.financial_cancellation_passwords where organization_id=p_organization_id for update;
 if found and not coalesce(p_reset_without_previous,false) then
  if nullif(p_previous_password,'') is null then
   return jsonb_build_object('success',false,'error','Informe a senha anterior.');
  end if;
  insert into private.financial_cancellation_attempts(organization_id,user_id) values(p_organization_id,v_user) on conflict do nothing;
  select * into v_attempt from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user for update;
  if v_attempt.window_started_at<=now()-interval '15 minutes' then
   update private.financial_cancellation_attempts set failures=0,window_started_at=now() where organization_id=p_organization_id and user_id=v_user;
   v_attempt.failures:=0;
  end if;
  if v_attempt.failures>=5 then return jsonb_build_object('success',false,'error','Limite de tentativas atingido. Aguarde 15 minutos.');end if;
  if octet_length(p_previous_password)>72 or extensions.crypt(p_previous_password,v_hash) is distinct from v_hash then
   update private.financial_cancellation_attempts set failures=failures+1 where organization_id=p_organization_id and user_id=v_user;
   return jsonb_build_object('success',false,'error','Senha anterior incorreta.');
  end if;
 end if;
 insert into private.financial_cancellation_passwords(organization_id,password_hash,updated_by)
 values(p_organization_id,extensions.crypt(p_password,extensions.gen_salt('bf',12)),v_user)
 on conflict(organization_id) do update set password_hash=excluded.password_hash,updated_by=excluded.updated_by,updated_at=now();
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id;
 return jsonb_build_object('success',true);
end;$$;

-- Old RPC must not remain an alternative reset path. It permits initial setup
-- only and rejects a failed response as an exception (no attempts are counted).
create or replace function public.set_financial_cancellation_password_v1(p_organization_id uuid,p_password text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
 v_result:=public.set_financial_cancellation_password_v2(p_organization_id,p_password,null,false);
 if not coalesce((v_result->>'success')::boolean,false) then
  raise exception '%',v_result->>'error' using errcode='22023';
 end if;
 return v_result;
end;$$;
revoke all on function public.set_financial_cancellation_password_v2(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.set_financial_cancellation_password_v2(uuid,text,text,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
