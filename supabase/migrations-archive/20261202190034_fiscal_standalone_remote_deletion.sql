alter table public.fiscal_goods_production_operations drop constraint fiscal_goods_production_operations_state_check;
alter table public.fiscal_goods_production_operations add constraint fiscal_goods_production_operations_state_check check (state in ('prepared','creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown','issuing','queued','issue_uncertain','processing','awaiting_confirmation','authorized','rejected','cancelled','checking','editing','edit_uncertain') or (state in ('deleting','delete_uncertain','deleted') and standalone_id is not null and remote_id is not null and issue_requested_at is null and official_number is null and access_key is null and protocol is null));
alter table public.fiscal_nfse_production_drafts drop constraint fiscal_nfse_production_drafts_state_check;
alter table public.fiscal_nfse_production_drafts add constraint fiscal_nfse_production_drafts_state_check check (state in ('creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown','issuing','queued','processing','awaiting_confirmation','issue_uncertain','authorized','rejected','cancelled','editing','edit_uncertain','discarded') or (state in ('deleting','delete_uncertain','deleted') and standalone_id is not null and remote_id is not null and issue_requested_at is null and official_number is null and access_key is null and protocol is null and cancel_state is null));
create function private.guard_standalone_fiscal_deletion() returns trigger language plpgsql set search_path to '' as $$
begin
 if old.state='deleted' or old.state='delete_uncertain' then
   raise exception 'Exclusão fiscal encerrada ou inconclusiva; conciliação administrativa necessária.' using errcode='23514';
 end if;
 if new.state='deleting' and old.state<>'draft' then raise exception 'Somente rascunho não transmitido.' using errcode='23514'; end if;
 if old.state='deleting' and new.state not in ('deleted','delete_uncertain') then raise exception 'Exclusão em andamento.' using errcode='23514'; end if;
 if new.state in ('deleted','delete_uncertain') and old.state<>'deleting' then raise exception 'Exclusão sem solicitação registrada.' using errcode='23514'; end if;
 return new;
end;
$$;
create trigger guard_standalone_goods_delete before update on public.fiscal_goods_production_operations for each row execute function private.guard_standalone_fiscal_deletion();
create trigger guard_standalone_nfse_delete before update on public.fiscal_nfse_production_drafts for each row execute function private.guard_standalone_fiscal_deletion();
