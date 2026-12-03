begin;
alter table public.fiscal_standalone_drafts add column local_revision integer not null default 0 check(local_revision>=0), add column local_updated_at timestamptz, add column local_updated_by uuid, add column discarded_at timestamptz, add column discarded_by uuid;
update public.fiscal_standalone_drafts set local_updated_at=created_at where local_updated_at is null;
alter table public.fiscal_standalone_drafts alter column local_updated_at set not null, alter column local_updated_at set default now();
-- Both ledger insertion and draft editing serialize on the same row.
create function private.guard_standalone_local_edit() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.discarded_at is not null or new.local_revision<>old.local_revision+1 or new.local_updated_at<=old.local_updated_at or new.id<>old.id or new.organization_id<>old.organization_id or new.binding_id<>old.binding_id or new.account_id<>old.account_id or new.cnpj<>old.cnpj or new.session_revision<>old.session_revision or new.created_at<>old.created_at or new.created_by<>old.created_by then raise exception 'OPERATION_CONFLICT'; end if;
 if exists(select 1 from public.fiscal_goods_production_operations where standalone_id=old.id) or exists(select 1 from public.fiscal_nfse_production_drafts where standalone_id=old.id) then raise exception 'OPERATION_CONFLICT'; end if;
 return new;
end $$;
create trigger guard_standalone_local_edit before update on public.fiscal_standalone_drafts for each row execute function private.guard_standalone_local_edit();
create function private.guard_standalone_local_claim() returns trigger language plpgsql security invoker set search_path='' as $$
declare r public.fiscal_standalone_drafts%rowtype;
begin
 if new.standalone_id is null then return new; end if;
 select * into r from public.fiscal_standalone_drafts where id=new.standalone_id for update;
 if not found or r.discarded_at is not null or r.local_updated_at is distinct from new.source_updated_at or r.organization_id<>new.organization_id or r.binding_id<>new.binding_id or r.account_id<>new.account_id or r.cnpj<>new.cnpj or r.session_revision<>new.session_revision or r.model<>(case when tg_table_name='fiscal_nfse_production_drafts' then 'NFSE' else '55' end) then raise exception 'OPERATION_CONFLICT'; end if;
 if exists(select 1 from public.fiscal_goods_production_operations where standalone_id=r.id) or exists(select 1 from public.fiscal_nfse_production_drafts where standalone_id=r.id) then raise exception 'OPERATION_CONFLICT'; end if;
 return new;
end $$;
create trigger guard_standalone_local_goods_claim before insert on public.fiscal_goods_production_operations for each row execute function private.guard_standalone_local_claim();
create trigger guard_standalone_local_nfse_claim before insert on public.fiscal_nfse_production_drafts for each row execute function private.guard_standalone_local_claim();
revoke all on function private.guard_standalone_local_edit(),private.guard_standalone_local_claim() from public,anon,authenticated;
grant execute on function private.guard_standalone_local_edit(),private.guard_standalone_local_claim() to service_role;
commit;