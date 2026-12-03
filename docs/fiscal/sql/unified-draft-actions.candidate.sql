begin;
-- Retain the local audit row for every deleted remote draft, irrespective of origin.
alter table public.fiscal_nfse_production_drafts drop constraint fiscal_nfse_production_drafts_state_check;
alter table public.fiscal_nfse_production_drafts add constraint fiscal_nfse_production_drafts_state_check check(state in ('creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown','issuing','queued','processing','awaiting_confirmation','issue_uncertain','authorized','rejected','cancelled','editing','edit_uncertain','discarded') or (state in ('deleting','delete_uncertain','deleted') and remote_id is not null and issue_requested_at is null and official_number is null and access_key is null and protocol is null and cancel_state is null));
alter table public.fiscal_goods_production_operations drop constraint fiscal_goods_production_operations_state_check;
alter table public.fiscal_goods_production_operations add constraint fiscal_goods_production_operations_state_check check(state in ('prepared','creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown','issuing','queued','issue_uncertain','processing','awaiting_confirmation','authorized','rejected','cancelled','checking','editing','edit_uncertain') or (state in ('deleting','delete_uncertain','deleted') and remote_id is not null and issue_requested_at is null and official_number is null and access_key is null and protocol is null));
-- Serialize local discard against any new fiscal claim.
create function private.guard_linked_local_claim() returns trigger language plpgsql security invoker set search_path='' as $$
declare d public.fiscal_order_drafts%rowtype;
begin
 if new.order_draft_id is null then return new; end if;
 select * into d from public.fiscal_order_drafts where id=new.order_draft_id for update;
 if not found or d.state<>'review' or d.organization_id<>new.organization_id or d.binding_id<>new.binding_id then raise exception 'OPERATION_CONFLICT'; end if;
 return new;
end $$;
create trigger guard_linked_goods_claim before insert on public.fiscal_goods_production_operations for each row execute function private.guard_linked_local_claim();
create trigger guard_linked_nfse_claim before insert on public.fiscal_nfse_production_drafts for each row execute function private.guard_linked_local_claim();
create or replace function private.guard_fiscal_order_draft_discard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.state='discarded' and old.state='review' and (exists(select 1 from public.fiscal_homologation_operations where order_draft_id=old.id) or exists(select 1 from public.fiscal_goods_production_operations where order_draft_id=old.id) or exists(select 1 from public.fiscal_nfse_production_drafts where order_draft_id=old.id)) then raise exception 'Rascunho já vinculado a uma operação de emissão.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function private.guard_linked_local_claim() from public,anon,authenticated;
grant execute on function private.guard_linked_local_claim() to service_role;
commit;