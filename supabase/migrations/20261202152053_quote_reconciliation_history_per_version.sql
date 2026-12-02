alter table private.service_order_quote_reconciliation_history
 add column history_id uuid not null default gen_random_uuid(),
 add column quote_version integer check (quote_version > 0);
-- Recover legacy version only when exactly one saved snapshot matches.
update private.service_order_quote_reconciliation_history h
set quote_version = (
 select case when count(distinct (v->>'version')::integer)=1 then min((v->>'version')::integer) end
 from public.service_order_quote_proposals q
 cross join lateral jsonb_array_elements(q.versions) v
 where q.id=h.quote_proposal_id and q.organization_id=h.organization_id
 and v->'items'=h.new_items and v->>'version' ~ '^[1-9][0-9]{0,8}$'
);
alter table private.service_order_quote_reconciliation_history
 drop constraint service_order_quote_reconciliation_history_pkey,
 add constraint service_order_quote_reconciliation_history_pkey primary key(history_id),
 add constraint service_order_quote_reconciliation_history_version_key unique(quote_proposal_id,quote_version);

create function private.capture_quote_reconciliation_version() returns trigger
language plpgsql security invoker set search_path='' as $$
declare v_version integer;
begin
 select q.version into v_version from public.service_order_quote_proposals q
 where q.id=new.quote_proposal_id and q.organization_id=new.organization_id
 and q.service_order_id=new.service_order_id and q.status='approved';
 if v_version is null or v_version<1 then
   raise exception 'Não foi possível identificar a versão aprovada do orçamento.' using errcode='23514';
 end if;
 if new.quote_version is not null and new.quote_version<>v_version then
   raise exception 'Versão do histórico não corresponde ao orçamento aprovado.' using errcode='23514';
 end if;
 new.quote_version:=v_version;
 return new;
end;
$$;
revoke all on function private.capture_quote_reconciliation_version() from public,anon,authenticated;
create trigger capture_quote_reconciliation_version
 before insert on private.service_order_quote_reconciliation_history
 for each row execute function private.capture_quote_reconciliation_version();
