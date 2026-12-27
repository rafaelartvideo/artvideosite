-- Classificação explícita "Atendimento em garantia" nos tipos de atendimento.
-- Independente de "Gerar certificado de garantia" (generates_warranty), que continua
-- exigindo o fluxo de orçamento. Não destrutiva e idempotente.

alter table public.service_types
  add column if not exists is_warranty_service boolean not null default false;

-- Backfill só do que é inequívoco pela estrutura já existente: tipo sem fluxo de
-- orçamento, que não é descarte e não cobra o cliente (garantia de fabricante com
-- recebível do parceiro). Nunca pelo nome. Os demais ficam como estão.
update public.service_types
   set is_warranty_service = true
 where not is_warranty_service
   and not quote_workflow_enabled
   and not is_disposal
   and not charge_customer;

-- Exclusividade no banco: vale também para chamadas diretas à API.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'service_types_warranty_service_exclusive'
       and conrelid = 'public.service_types'::regclass
  ) then
    alter table public.service_types
      add constraint service_types_warranty_service_exclusive
      check (
        not is_warranty_service
        or (not quote_workflow_enabled and not is_disposal)
      );
  end if;
end $$;

-- Expõe a propriedade nas duas leituras que alimentam as telas, preservando o corpo atual.
do $$
declare
  v_sig text;
  v_def text;
  v_new text;
begin
  foreach v_sig in array array[
    'public.load_service_types_configuration_v1(uuid)',
    'public.load_orders_reference_data_v1(uuid)'
  ] loop
    v_def := pg_get_functiondef(v_sig::regprocedure);
    if position('is_warranty_service' in v_def) > 0 then
      continue;
    end if;
    v_new := replace(
      v_def,
      '''generates_warranty'', item.generates_warranty,',
      '''generates_warranty'', item.generates_warranty, ''is_warranty_service'', item.is_warranty_service,'
    );
    if v_new = v_def then
      raise exception 'Trecho esperado não encontrado em %', v_sig;
    end if;
    execute v_new;
  end loop;
end $$;

-- Permissão efetiva de um usuário informado, para Edge Functions com service role (captura pelo celular).
-- Respeita negação explícita (user_permission_overrides.is_allowed = false), membro/perfil/empresa ativos,
-- horário de acesso do funcionário e permissão herdada da plataforma, exatamente como as telas.
-- Só o service_role executa; o usuário chamador não consegue consultar a permissão de outra pessoa.
create or replace function public.check_device_capture_permission_v1(
  p_organization_id uuid, p_user_id uuid, p_permission_key text
) returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_previous text := current_setting('request.jwt.claim.sub', true);
  v_allowed boolean;
begin
  if p_organization_id is null or p_user_id is null or coalesce(p_permission_key, '') = '' then
    return false;
  end if;
  if not exists (
    select 1
      from public.organization_members m
      join public.profiles p on p.id = m.user_id and p.is_active
      join public.organizations o on o.id = m.organization_id and o.status = 'active'
     where m.organization_id = p_organization_id and m.user_id = p_user_id and m.status = 'active'
  ) then
    return false;
  end if;
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  v_allowed := private.has_effective_organization_permission(p_organization_id, p_permission_key);
  perform set_config('request.jwt.claim.sub', coalesce(v_previous, ''), true);
  return coalesce(v_allowed, false);
end $function$;

revoke all on function public.check_device_capture_permission_v1(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.check_device_capture_permission_v1(uuid, uuid, text) to service_role;
