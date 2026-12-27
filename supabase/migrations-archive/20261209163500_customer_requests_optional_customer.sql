begin;

alter table public.customer_requests alter column customer_id drop not null;
alter table public.customer_requests add column if not exists customer_name text
  check (customer_name is null or length(btrim(customer_name)) between 1 and 200);

create or replace function private.customer_request_before_write()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.created_by := (select auth.uid());
    new.customer_name := case when new.customer_id is null then nullif(btrim(new.customer_name),'') else null end;
  else
    if new.organization_id is distinct from old.organization_id
       or new.customer_id is distinct from old.customer_id
       or new.customer_name is distinct from old.customer_name
       or new.request_kind is distinct from old.request_kind
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'Somente a situacao ou a descricao do pedido podem ser alteradas.' using errcode='42501';
    end if;
  end if;
  if new.customer_id is not null and not exists (
    select 1 from public.customers c
    where c.id=new.customer_id and c.organization_id=new.organization_id
  ) then
    raise exception 'O cliente deve pertencer a empresa ativa.' using errcode='23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop policy if exists customer_requests_insert on public.customer_requests;
create policy customer_requests_insert on public.customer_requests
for insert to authenticated
with check (
  created_by=(select auth.uid())
  and private.has_tenant_module_permission(organization_id,'customer_requests','customer_requests.create')
  and (customer_id is null or exists (
    select 1 from public.customers c
    where c.id=customer_requests.customer_id and c.organization_id=customer_requests.organization_id
  ))
);
commit;
