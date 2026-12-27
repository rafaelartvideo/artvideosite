begin;
alter table public.crm_manual_leads add column customer_entity_id uuid references public.entities(id) on delete restrict;
alter table public.crm_manual_leads add column converted_at timestamptz;
alter table public.crm_manual_leads add column converted_by uuid;
alter table public.crm_manual_leads add constraint crm_lead_conversion_consistency check ((customer_entity_id is null and converted_at is null and converted_by is null) or (customer_entity_id is not null and converted_at is not null and converted_by is not null));
create index crm_manual_leads_customer_idx on public.crm_manual_leads(organization_id,customer_entity_id,converted_at desc) where customer_entity_id is not null;
grant update(customer_entity_id) on public.crm_manual_leads to authenticated;
create function private.crm_manual_lead_conversion_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if old.customer_entity_id is not null then
    if new.customer_entity_id is distinct from old.customer_entity_id then raise exception 'Lead já vinculado a um cliente.' using errcode='23514'; end if;
    return new;
  end if;
  if new.customer_entity_id is null then return new; end if;
  if not private.crm_customer_relationship_allowed(new.organization_id,new.customer_entity_id,true) or not exists (
    select 1 from public.entities e where e.id=new.customer_entity_id and e.organization_id=new.organization_id and e.is_active and e.legacy_customer_id is not null
  ) then raise exception 'Cliente inválido ou indisponível nesta empresa.' using errcode='42501'; end if;
  new.converted_at=now();
  new.converted_by=auth.uid();
  return new;
end $$;
revoke all on function private.crm_manual_lead_conversion_guard() from public,anon,authenticated;
create trigger crm_manual_lead_conversion_guard before update of customer_entity_id on public.crm_manual_leads for each row execute function private.crm_manual_lead_conversion_guard();
commit;