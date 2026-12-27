alter table public.fiscal_nfse_production_drafts
  drop constraint fiscal_nfse_production_drafts_state_check,
  add constraint fiscal_nfse_production_drafts_state_check check (state in ('creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown','issuing','queued','processing','awaiting_confirmation','issue_uncertain','authorized','rejected','cancelled','editing','edit_uncertain','discarded')),
  add constraint fiscal_nfse_discarded_unsent_check check (state <> 'discarded' or (issue_enabled is false and issue_requested_at is null and official_number is null and access_key is null and protocol is null and cancel_state is null));
alter table public.fiscal_nfse_production_drafts drop constraint fiscal_nfse_production_drafts_organization_id_service_order_key;
create unique index fiscal_nfse_one_active_per_os on public.fiscal_nfse_production_drafts(organization_id,service_order_id) where state <> 'discarded';

create function private.guard_discarded_nfse_operation() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if old.state='discarded' then
      raise exception 'Operação fiscal descartada é imutável.' using errcode='23514';
    end if;
    if new.state='discarded' then
      if old.state not in ('draft','validated','validation_rejected') or old.issue_requested_at is not null
        or old.official_number is not null or old.access_key is not null or old.protocol is not null
        or old.cancel_state is not null or new.issue_enabled is distinct from false
        or (to_jsonb(new)-'state'-'issue_enabled'-'updated_at'-'updated_by') is distinct from (to_jsonb(old)-'state'-'issue_enabled'-'updated_at'-'updated_by')
        or not exists(select 1 from public.fiscal_order_drafts d where d.id=old.order_draft_id and d.organization_id=old.organization_id and d.state='discarded')
      then raise exception 'Apenas rascunhos não transmitidos podem ser descartados.' using errcode='23514'; end if;
      return new;
    end if;
  elsif new.state='discarded' then
    raise exception 'Não é permitido criar operação descartada.' using errcode='23514';
  end if;
  if not exists(select 1 from public.fiscal_order_drafts d where d.id=new.order_draft_id and d.organization_id=new.organization_id and d.state='review') then
    raise exception 'A preparação fiscal não está ativa.' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_discarded_nfse_operation() from public,anon,authenticated;
create trigger guard_discarded_nfse_operation before insert or update on public.fiscal_nfse_production_drafts for each row execute function private.guard_discarded_nfse_operation();

create function private.discard_linked_nfse_operation() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.state='discarded' and new.state is distinct from old.state then
    raise exception 'Rascunho descartado não pode ser reativado.' using errcode='23514';
  end if;
  if old.state='review' and new.state='discarded' then
    update public.fiscal_nfse_production_drafts
    set state='discarded',issue_enabled=false,updated_at=now(),updated_by=new.updated_by
    where order_draft_id=new.id and organization_id=new.organization_id and state<>'discarded';
  end if;
  return new;
end;
$$;
revoke all on function private.discard_linked_nfse_operation() from public,anon,authenticated;
create trigger discard_linked_nfse_operation after update of state on public.fiscal_order_drafts for each row execute function private.discard_linked_nfse_operation();
