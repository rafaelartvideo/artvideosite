-- "Validado" nas telas que só exibem o cadastro do cliente (listas, detalhes, atendimentos).
--
-- Migration não destrutiva: cria apenas uma função de leitura. A tela envia os pares cliente/número que já
-- está mostrando e recebe de volta só os que têm validação ativa; nenhum telefone novo é revelado.
create or replace function public.customer_whatsapp_validated_numbers_v1(
  p_organization_id uuid, p_customer_refs uuid[], p_phones text[]
) returns table (customer_ref uuid, phone text, validated_at timestamptz)
language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null or not (
    private.can_read_company_settings(p_organization_id) or exists (
      select 1 from public.my_organization_permissions(p_organization_id) p
      where p.permission_key in ('customers.view', 'customers.details.view', 'customers.create', 'customers.edit',
        'customers.update', 'orders.view', 'orders.details.view', 'orders.create', 'orders.edit',
        'customer_requests.create', 'customer_requests.update', 'registrations.records.view',
        'registrations.records.create', 'sales.view', 'sales.create', 'sales.quick_customer', 'pdv.sales.create',
        'quotes.view', 'quotes.details.view', 'agenda.view', 'agenda.details.view', 'pbx.view',
        'whatsapp.inbox.view', 'field_tracking.view', 'field_tracking.manage', 'finance.view'))
  ) then
    raise exception 'Sem permissão para consultar a validação do WhatsApp.' using errcode = '42501';
  end if;
  if cardinality(p_customer_refs) is distinct from cardinality(p_phones) or cardinality(p_customer_refs) > 200 then
    raise exception 'Consulta inválida.' using errcode = '22023';
  end if;

  return query
    select asked.ref, asked.number, v.validated_at
    from unnest(p_customer_refs, p_phones) as asked(ref, number)
    cross join lateral (select private.wa_validation_customer_v1(p_organization_id, asked.ref) as id offset 0) found
    join public.customer_whatsapp_validations v
      on v.organization_id = p_organization_id and v.customer_id = found.id and v.revoked_at is null
      and v.phone_e164 = public.customer_whatsapp_canonical_v1(asked.number)
    join public.customers c
      on c.id = v.customer_id and c.organization_id = v.organization_id
      and public.customer_whatsapp_canonical_v1(c.whatsapp) = v.phone_e164;
end $$;

revoke all on function public.customer_whatsapp_validated_numbers_v1(uuid, uuid[], text[]) from public, anon;
grant execute on function public.customer_whatsapp_validated_numbers_v1(uuid, uuid[], text[]) to authenticated;
