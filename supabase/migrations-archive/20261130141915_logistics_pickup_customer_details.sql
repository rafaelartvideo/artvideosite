set local lock_timeout='3s';
alter table public.logistics_jobs add column pickup_customer_id uuid references public.customers(id) on delete restrict,add column pickup_equipment_type_id uuid references public.equipment_types(id) on delete restrict,add column pickup_whatsapp text check(pickup_whatsapp is null or pickup_whatsapp ~ '^[0-9]{10,11}$'),add column pickup_address jsonb check(pickup_address is null or jsonb_typeof(pickup_address)='object');
grant insert(pickup_customer_id,pickup_equipment_type_id,pickup_whatsapp,pickup_address) on public.logistics_jobs to authenticated;
create function private.validate_pickup_customer_link() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.pickup_customer_id is null and new.pickup_equipment_type_id is null and new.pickup_address is null and new.pickup_whatsapp is null then return new;end if;
  if new.order_id is not null or new.kind<>'pickup' or new.pickup_customer_id is null or new.pickup_equipment_type_id is null or new.pickup_address is null then raise exception 'Informe cliente, equipamento e endereço da coleta.';end if;
  if not exists(select 1 from public.customers c where c.id=new.pickup_customer_id and c.organization_id=new.organization_id and ((c.customer_type='PJ' and length(regexp_replace(coalesce(c.cnpj,''),'[^0-9]','','g'))=14) or (c.customer_type='PF' and length(regexp_replace(coalesce(c.document,''),'[^0-9]','','g'))=11))) then raise exception 'Cliente sem CPF/CNPJ ou indisponível nesta empresa.';end if;
  if not exists(select 1 from public.equipment_types e where e.id=new.pickup_equipment_type_id and e.organization_id=new.organization_id and e.is_active) then raise exception 'Tipo de equipamento indisponível.';end if;
  if exists(select 1 from unnest(array['zip_code','street','number','neighborhood','city','state']) k where length(btrim(coalesce(new.pickup_address->>k,'')))=0) or new.pickup_address->>'zip_code' !~ '^[0-9]{5}-?[0-9]{3}$' or new.pickup_address->>'state' !~ '^[A-Z]{2}$' then raise exception 'Endereço da coleta incompleto.';end if;
 else
  if new.pickup_customer_id is distinct from old.pickup_customer_id or new.pickup_equipment_type_id is distinct from old.pickup_equipment_type_id or new.pickup_whatsapp is distinct from old.pickup_whatsapp or new.pickup_address is distinct from old.pickup_address then raise exception 'Dados originais da coleta não podem ser alterados.';end if;
  if old.pickup_customer_id is not null and new.order_id is distinct from old.order_id and not exists(select 1 from public.service_orders o where o.id=new.order_id and o.organization_id=new.organization_id and o.customer_id=old.pickup_customer_id) then raise exception 'A OS pertence a outro cliente.';end if;
 end if;
 return new;
end $$;
create trigger b_validate_pickup_customer_link before insert or update on public.logistics_jobs for each row execute function private.validate_pickup_customer_link();
revoke all on function private.validate_pickup_customer_link() from public,anon,authenticated;
