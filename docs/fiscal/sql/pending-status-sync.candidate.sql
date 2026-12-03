begin;
alter table public.fiscal_goods_production_operations add column status_checked_at timestamptz;
alter table public.fiscal_nfse_production_drafts add column status_checked_at timestamptz;
create index fiscal_goods_pending_status_check on public.fiscal_goods_production_operations(binding_id,session_revision,status_checked_at asc nulls first,updated_at) where state in ('issuing','queued','processing','awaiting_confirmation','issue_uncertain') and remote_id is not null;
create index fiscal_nfse_pending_status_check on public.fiscal_nfse_production_drafts(binding_id,session_revision,status_checked_at asc nulls first,updated_at) where state in ('issuing','queued','processing','awaiting_confirmation','issue_uncertain') and remote_id is not null;
create table public.fiscal_status_sync_limits(
 account_id uuid primary key references public.fiscal_provider_accounts(id) on delete cascade,
 next_check_at timestamptz not null,
 last_binding_id uuid not null references public.fiscal_organization_bindings(id) on delete cascade
);
alter table public.fiscal_status_sync_limits enable row level security;
revoke all on public.fiscal_status_sync_limits from public,anon,authenticated;
grant select,insert,update on public.fiscal_status_sync_limits to service_role;
create function public.fiscal_claim_status_sync(p_account uuid,p_binding uuid,p_revision bigint)
returns boolean language plpgsql security invoker set search_path='' as $$
declare claimed uuid;
begin
 if not exists(select 1 from public.fiscal_organization_bindings b join public.fiscal_provider_accounts a on a.id=b.account_id where b.id=p_binding and b.account_id=p_account and b.is_enabled and b.sync_enabled and a.is_active and a.session_revision=p_revision) then return false; end if;
 insert into public.fiscal_status_sync_limits as l(account_id,next_check_at,last_binding_id) values(p_account,now()+interval '2 minutes',p_binding)
 on conflict(account_id) do update set next_check_at=excluded.next_check_at,last_binding_id=excluded.last_binding_id where l.next_check_at<=now()
 returning account_id into claimed;
 return claimed is not null;
end $$;
revoke all on function public.fiscal_claim_status_sync(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.fiscal_claim_status_sync(uuid,uuid,bigint) to service_role;
commit;