-- Partner modalities and dedicated warranty clearing accounts.
-- No financial movement is created. Existing ledger and settlements are preserved.
begin;
alter table public.entities add column if not exists partner_modalities text[] not null default '{}'::text[];
alter table public.entities add column if not exists warranty_auto_account boolean not null default true;
alter table public.entities add constraint entities_partner_modalities_check
  check (partner_modalities <@ array['warranty','commercial','logistics','other']::text[]
    and array_position(partner_modalities,null::text) is null);
create unique index if not exists entities_warranty_org_id_uidx on public.entities(organization_id,id);
alter table public.financial_accounts add column if not exists warranty_partner_id uuid;
alter table public.financial_accounts add constraint financial_accounts_warranty_partner_fkey
  foreign key (organization_id,warranty_partner_id) references public.entities(organization_id,id) on delete restrict;
alter table public.financial_accounts add constraint financial_accounts_warranty_type_check
  check (warranty_partner_id is null or (account_type='other' and not allows_cash_session));
create unique index if not exists financial_accounts_warranty_partner_uidx
  on public.financial_accounts(organization_id,warranty_partner_id) where warranty_partner_id is not null;

-- Narrow internal automation: the trigger only maintains one account for an
-- already-authorized partner registration. No callable financial write RPC.
create or replace function private.sync_warranty_partner_account()
returns trigger language plpgsql security definer set search_path=''
as $fn$
declare
  v_id uuid;
  v_partner public.entities%rowtype;
  v_account public.financial_accounts%rowtype;
  v_name text;
  v_active_partner boolean;
begin
  if tg_table_name='entity_roles' then
    if new.role<>'partner' then return new; end if;
    v_id:=new.entity_id;
  else
    v_id:=new.id;
  end if;
  select * into v_partner from public.entities where id=v_id;
  if not found then return new; end if;
  -- Entity/role RLS protects the initiating write. Do not accept caller-supplied
  -- organizations or account IDs. The only writes are for this entity's org.
  if auth.uid() is not null and not (
    private.has_effective_organization_permission(v_partner.organization_id,'customers.create') or
    private.has_effective_organization_permission(v_partner.organization_id,'customers.edit') or
    private.has_effective_organization_permission(v_partner.organization_id,'customers.update')
  ) then return new; end if;
  -- Ordinary non-partner changes must not serialize unrelated registration writes.
  if not ('warranty'=any(v_partner.partner_modalities)) and not exists(
    select 1 from public.financial_accounts a where a.organization_id=v_partner.organization_id and a.warranty_partner_id=v_id
  ) then return new; end if;
  select exists(select 1 from public.entity_roles where entity_id=v_id and role='partner' and is_active)
    into v_active_partner;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('warranty-account:'||v_partner.organization_id::text,0));
  select * into v_account from public.financial_accounts
    where organization_id=v_partner.organization_id and warranty_partner_id=v_id for update;
  if v_account.id is null and not (
    v_partner.is_active and v_active_partner and 'warranty'=any(v_partner.partner_modalities)
    and v_partner.warranty_auto_account
    and exists(select 1 from public.organizations o
      join public.organization_modules om on om.organization_id=o.id
      join public.system_modules sm on sm.key=om.module_key
      where o.id=v_partner.organization_id and o.status='active' and om.module_key='finance'
        and om.is_enabled and sm.is_active)
    and coalesce(v_partner.registration_source,'crm')<>'test'
  ) then return new; end if;
  v_name:=btrim(v_partner.name);
  -- Never attach an unrelated account just because its display name matches.
  if exists(select 1 from public.financial_accounts a where a.organization_id=v_partner.organization_id
      and lower(btrim(a.name))=lower(v_name) and a.id is distinct from v_account.id) then
    v_name:=v_name||' (Garantia)';
    if exists(select 1 from public.financial_accounts a where a.organization_id=v_partner.organization_id
        and lower(btrim(a.name))=lower(v_name) and a.id is distinct from v_account.id) then
      v_name:=v_name||' · '||v_id::text;
    end if;
  end if;
  if v_account.id is null then
    insert into public.financial_accounts(organization_id,name,account_type,description,allows_cash_session,is_active,
      warranty_partner_id,opening_balance_configured_at,created_by)
    values(v_partner.organization_id,v_name,'other','Conta de garantia vinculada ao cadastro do parceiro.',false,true,
      v_id,now(),(select id from public.profiles where id=auth.uid()));
  elsif v_account.name is distinct from v_name then
    -- Keep its ID, status, ledger and all historical settlements.
    update public.financial_accounts set name=v_name where id=v_account.id and organization_id=v_partner.organization_id;
  end if;
  return new;
end;
$fn$;
revoke all on function private.sync_warranty_partner_account() from public,anon,authenticated;
create trigger sync_warranty_partner_from_role after insert or update of is_active on public.entity_roles
  for each row execute function private.sync_warranty_partner_account();
create trigger sync_warranty_partner_from_entity after update of name,partner_modalities,warranty_auto_account,is_active on public.entities
  for each row execute function private.sync_warranty_partner_account();

-- Keep the original save_registration permission checks, legacy sync and RPC
-- signature; add the two fields to its existing insert/update transaction.
do $patch$
declare v_definition text; v_new text;
begin
  select pg_get_functiondef('public.save_registration(uuid,uuid,jsonb,text[],jsonb,jsonb)'::regprocedure) into v_definition;
  v_new:=replace(v_definition,
    'state_registration, municipal_registration, birth_date, foundation_date, phone, whatsapp, gender, email, is_active',
    'state_registration, municipal_registration, birth_date, foundation_date, phone, whatsapp, gender, email, is_active, partner_modalities, warranty_auto_account');
  if v_new=v_definition then raise exception 'save_registration insert columns changed'; end if;
  v_definition:=v_new;
  v_new:=replace(v_definition,
    $old$coalesce((p_entity->>'is_active')::boolean, true)
    );$old$,
    $new$coalesce((p_entity->>'is_active')::boolean, true),
      case when v_has_partner then array(select distinct jsonb_array_elements_text(coalesce(p_entity->'partner_modalities','[]'::jsonb))) else array[]::text[] end,
      coalesce((p_entity->>'warranty_auto_account')::boolean,true)
    );$new$);
  if v_new=v_definition then raise exception 'save_registration insert values changed'; end if;
  v_definition:=v_new;
  v_new:=replace(v_definition,
    $old$is_active = coalesce((p_entity->>'is_active')::boolean, is_active),
      updated_at = timezone('utc', now())$old$,
    $new$is_active = coalesce((p_entity->>'is_active')::boolean, is_active),
      partner_modalities = case when not v_has_partner then array[]::text[] when p_entity ? 'partner_modalities' then array(select distinct jsonb_array_elements_text(p_entity->'partner_modalities')) else partner_modalities end,
      warranty_auto_account = coalesce((p_entity->>'warranty_auto_account')::boolean,warranty_auto_account),
      updated_at = timezone('utc', now())$new$);
  if v_new=v_definition then raise exception 'save_registration update changed'; end if;
  execute v_new;
end
$patch$;

-- Migrate only established warranty relationships, never guess by name.
update public.entities e set partner_modalities=array['warranty']::text[]
  where e.is_active and exists(select 1 from public.entity_roles r where r.entity_id=e.id and r.role='partner' and r.is_active)
    and exists(select 1 from public.financial_entries f where f.organization_id=e.organization_id
      and f.counterpart_entity_id=e.id and f.source_details->>'billing_model'='partner_warranty');

-- Enforce classification in the existing authorized warranty RPC, not just UI.
do $patch$
declare v_definition text; v_new text;
begin
  select pg_get_functiondef('public.prepare_warranty_receivable_v1(uuid,uuid,uuid,numeric,date,text)'::regprocedure) into v_definition;
  v_new:=replace(v_definition,$old$and er.role='partner' and er.is_active$old$,
    $new$and er.role='partner' and er.is_active and 'warranty'=any(e.partner_modalities)$new$);
  if v_new=v_definition then raise exception 'prepare_warranty_receivable_v1 partner filter changed'; end if;
  execute v_new;
  select pg_get_functiondef('public.load_finance_foundation_v1(uuid)'::regprocedure) into v_definition;
  v_new:=replace(v_definition,$old$'is_active', account.is_active$old$,
    $new$'is_active', account.is_active, 'warranty_partner_id', account.warranty_partner_id$new$);
  if v_new=v_definition then raise exception 'load_finance_foundation_v1 account fields changed'; end if;
  execute v_new;
end
$patch$;
notify pgrst,'reload schema';
commit;
