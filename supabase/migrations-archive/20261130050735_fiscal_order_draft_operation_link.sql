begin;
alter table public.fiscal_homologation_operations
  add column order_draft_id uuid references public.fiscal_order_drafts(id) on delete restrict;
create unique index fiscal_homologation_order_draft_uidx on public.fiscal_homologation_operations(order_draft_id) where order_draft_id is not null;
create or replace function private.guard_fiscal_order_draft_operation()
returns trigger language plpgsql security invoker set search_path='' as $$
declare d public.fiscal_order_drafts%rowtype; v_updated timestamptz;
begin
  if tg_op='UPDATE' and new.order_draft_id is distinct from old.order_draft_id then
    raise exception 'O vínculo de origem fiscal é imutável.' using errcode='23514';
  end if;
  if new.order_draft_id is null then return new; end if;
  if tg_op='UPDATE' and (new.state is not distinct from old.state or new.state not in ('creating','validating','issuing','processing')) then return new; end if;
  select * into d from public.fiscal_order_drafts where id=new.order_draft_id for share;
  if not found or d.state<>'review' or d.organization_id<>new.organization_id or d.binding_id<>new.binding_id or d.environment<>new.environment or d.model<>new.model then
    raise exception 'Origem fiscal incompatível ou descartada.' using errcode='23514';
  end if;
  select updated_at into v_updated from public.service_orders where id=d.service_order_id and organization_id=d.organization_id for share;
  if not found or v_updated is distinct from d.source_updated_at then
    raise exception 'A OS foi alterada desde a preparação fiscal.' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_fiscal_order_draft_operation() from public,anon,authenticated;
create trigger fiscal_order_draft_operation_guard before insert or update of state,order_draft_id on public.fiscal_homologation_operations
for each row execute function private.guard_fiscal_order_draft_operation();

create or replace function private.guard_fiscal_order_draft_discard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.state='discarded' and old.state='review' and exists(select 1 from public.fiscal_homologation_operations where order_draft_id=old.id) then
    raise exception 'Rascunho já vinculado a uma operação de emissão.' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_fiscal_order_draft_discard() from public,anon,authenticated;
create trigger fiscal_order_draft_discard_guard before update of state on public.fiscal_order_drafts
for each row execute function private.guard_fiscal_order_draft_discard();
commit;
