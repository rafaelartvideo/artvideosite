create table public.fiscal_standalone_drafts (
 id uuid primary key,
 organization_id uuid not null,
 binding_id uuid not null,
 account_id uuid not null,
 cnpj text not null,
 model text not null check(model in ('55','NFSE')),
 commercial jsonb not null check(jsonb_typeof(commercial)='object'),
 profile_id jsonb not null check(jsonb_typeof(profile_id) in ('string','number')),
 profile_version jsonb not null check(jsonb_typeof(profile_version) in ('string','number')),
 series text not null check(series ~ '^[0-9]{1,3}$'),
 total_cents bigint not null check(total_cents>0),
 session_revision bigint not null check(session_revision>0),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique(id,organization_id,binding_id,account_id,cnpj,model),
 foreign key(binding_id,organization_id,account_id,cnpj) references public.fiscal_organization_bindings(id,organization_id,account_id,cnpj) on delete restrict
);
alter table public.fiscal_standalone_drafts enable row level security;
revoke all on public.fiscal_standalone_drafts from public,anon,authenticated;
grant select,insert on public.fiscal_standalone_drafts to service_role;
create index fiscal_standalone_binding_date on public.fiscal_standalone_drafts(binding_id,created_at desc,id);
alter table public.fiscal_goods_production_operations add column standalone_id uuid;
alter table public.fiscal_goods_production_operations drop constraint fiscal_goods_production_source_check;
alter table public.fiscal_goods_production_operations add constraint fiscal_goods_production_source_check check(
 (standalone_id is null and ((order_draft_id is not null and service_order_id is not null and sales_order_id is null) or (order_draft_id is null and service_order_id is null and sales_order_id is not null)))
 or (standalone_id is not null and order_draft_id is null and service_order_id is null and sales_order_id is null and model='55'));
alter table public.fiscal_goods_production_operations add constraint fiscal_goods_standalone_fk foreign key(standalone_id,organization_id,binding_id,account_id,cnpj,model) references public.fiscal_standalone_drafts(id,organization_id,binding_id,account_id,cnpj,model) on delete restrict;
create unique index fiscal_goods_standalone_unique on public.fiscal_goods_production_operations(standalone_id) where standalone_id is not null;
alter table public.fiscal_nfse_production_drafts add column standalone_id uuid;
alter table public.fiscal_nfse_production_drafts alter column service_order_id drop not null, alter column order_draft_id drop not null;
alter table public.fiscal_nfse_production_drafts add column standalone_model text generated always as ('NFSE'::text) stored;
alter table public.fiscal_nfse_production_drafts add constraint fiscal_nfse_source_check check((standalone_id is null and service_order_id is not null and order_draft_id is not null) or (standalone_id is not null and service_order_id is null and order_draft_id is null));
alter table public.fiscal_nfse_production_drafts add constraint fiscal_nfse_standalone_fk foreign key(standalone_id,organization_id,binding_id,account_id,cnpj,standalone_model) references public.fiscal_standalone_drafts(id,organization_id,binding_id,account_id,cnpj,model) on delete restrict;
create unique index fiscal_nfse_standalone_unique on public.fiscal_nfse_production_drafts(standalone_id) where standalone_id is not null;
create or replace function private.guard_discarded_nfse_operation() returns trigger language plpgsql set search_path to '' as $function$
begin
 if new.standalone_id is not null then
   if new.state='discarded' or (tg_op='UPDATE' and (old.standalone_id is distinct from new.standalone_id or old.state='discarded')) then
     raise exception 'Operação avulsa não pode ser descartada por este fluxo.' using errcode='23514';
   end if;
   if not exists(select 1 from public.fiscal_standalone_drafts d where d.id=new.standalone_id and d.organization_id=new.organization_id and d.binding_id=new.binding_id and d.account_id=new.account_id and d.cnpj=new.cnpj and d.model='NFSE') then
     raise exception 'Preparação avulsa indisponível.' using errcode='23514';
   end if;
   return new;
 end if;
 if tg_op='UPDATE' then
   if old.standalone_id is not null or old.state='discarded' then raise exception 'Operação fiscal descartada ou avulsa é imutável quanto à origem.' using errcode='23514'; end if;
   if new.state='discarded' then
     if old.state not in ('draft','validated','validation_rejected') or old.issue_requested_at is not null
       or old.official_number is not null or old.access_key is not null or old.protocol is not null
       or old.cancel_state is not null or new.issue_enabled is distinct from false
       or (to_jsonb(new)-'state'-'issue_enabled'-'updated_at'-'updated_by') is distinct from (to_jsonb(old)-'state'-'issue_enabled'-'updated_at'-'updated_by')
       or not exists(select 1 from public.fiscal_order_drafts d where d.id=old.order_draft_id and d.organization_id=old.organization_id and d.state='discarded')
     then raise exception 'Apenas rascunhos não transmitidos podem ser descartados.' using errcode='23514'; end if;
     return new;
   end if;
 elsif new.state='discarded' then raise exception 'Não é permitido criar operação descartada.' using errcode='23514'; end if;
 if not exists(select 1 from public.fiscal_order_drafts d where d.id=new.order_draft_id and d.organization_id=new.organization_id and d.state='review') then
   raise exception 'A preparação fiscal não está ativa.' using errcode='23514';
 end if;
 return new;
end;
$function$;
create trigger fiscal_standalone_signal_insert after insert on public.fiscal_standalone_drafts referencing new table as inserted for each statement execute function private.signal_fiscal_document_changes();
