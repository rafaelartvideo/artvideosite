begin;
-- Warranty returns intentionally inherit identity from their original order,
-- without duplicating technical-field snapshots or making return fields editable.
create or replace function private.refresh_order_equipment_identifiers(p_order_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare o public.service_orders%rowtype;
begin
 select * into o from public.service_orders where id=p_order_id for update;
 if not found then return; end if;
 delete from private.order_equipment_identifiers where order_id=o.id;
 insert into private.order_equipment_identifiers(order_id,organization_id,technical_field_id,field_key,normalized_value,active)
 select o.id,o.organization_id,f.id,f.field_key,n.value,o.completed_at is null and o.cancelled_at is null
 from public.service_order_technical_values v
 join public.equipment_type_technical_fields l on l.organization_id=o.organization_id and l.equipment_type_id=o.equipment_type_id and l.technical_field_id=v.technical_field_id and l.is_identifier
 join public.technical_fields f on f.id=l.technical_field_id and f.organization_id=o.organization_id
 cross join lateral (select upper(btrim(coalesce(v.value_text,v.value_number::text,''))) value) n
 where v.service_order_id=coalesce(o.return_root_id,o.id) and v.organization_id=o.organization_id and f.field_key<>'numero_serie'
 and (f.field_key<>'imei' or n.value ~ '^[0-9]{15}$')
 and length(n.value) between 2 and 200 and n.value not in ('NÃO INFORMADO','NAO INFORMADO','SEM SÉRIE','SEM SERIE','N/A','N/D','-','0');
exception when unique_violation then
 raise exception 'Este identificador já possui uma OS aberta. Acesse o atendimento existente.' using errcode='23505';
end $$;
create or replace function public.find_active_equipment_identifier_v1(p_organization_id uuid,p_customer_id uuid,p_field_id uuid,p_value text,p_check_warranty boolean default true)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare n text:=upper(btrim(coalesce(p_value,''))); a jsonb; w jsonb; c record; eligibility jsonb;
 today date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if auth.uid() is null or not private.is_organization_member(p_organization_id)
 or not (private.has_effective_organization_permission(p_organization_id,'orders.create') or private.has_effective_organization_permission(p_organization_id,'orders.edit'))
 then raise exception 'Sem permissão para consultar o equipamento.' using errcode='42501';end if;
 if p_customer_id is null or length(n) not between 2 and 200 or n in ('NÃO INFORMADO','NAO INFORMADO','SEM SÉRIE','SEM SERIE','N/A','N/D','-','0') then return null;end if;
 if exists(select 1 from public.technical_fields f where f.id=p_field_id and f.organization_id=p_organization_id and f.field_key='imei') and n !~ '^[0-9]{15}$' then return null;end if;
 if not exists(select 1 from public.equipment_type_technical_fields l where l.organization_id=p_organization_id and l.technical_field_id=p_field_id and l.is_identifier) then return null;end if;
 select jsonb_build_object('id',o.id,'os_number',o.os_number) into a
 from public.service_orders o join public.service_order_technical_values v on v.service_order_id=coalesce(o.return_root_id,o.id) and v.organization_id=o.organization_id
 where o.organization_id=p_organization_id and o.customer_id=p_customer_id and o.completed_at is null and o.cancelled_at is null
 and v.technical_field_id=p_field_id and upper(btrim(coalesce(v.value_text,v.value_number::text,'')))=n
 order by o.created_at desc,o.id limit 1;
 if a is not null then return jsonb_build_object('active',a,'warranty',null);end if;
 if p_check_warranty and private.has_effective_organization_permission(p_organization_id,'orders.create') then
 for c in select o.id,o.os_number,wc.expires_at from public.service_orders o
 join public.service_order_technical_values v on v.service_order_id=coalesce(o.return_root_id,o.id) and v.organization_id=o.organization_id
 join public.service_order_warranty_certificates wc on wc.service_order_id=o.id and wc.organization_id=o.organization_id
 where o.organization_id=p_organization_id and o.customer_id=p_customer_id and o.completed_at is not null and o.cancelled_at is null and o.closure_outcome is null
 and wc.starts_at<=today and wc.expires_at>=today and v.technical_field_id=p_field_id
 and upper(btrim(coalesce(v.value_text,v.value_number::text,'')))=n
 order by o.completed_at desc,wc.expires_at desc,o.id
 loop
 eligibility:=public.check_service_order_return_eligibility_v1(c.id);
 if (eligibility->>'eligible')::boolean or eligibility->>'reason'='active_return' then
  w:=jsonb_build_object('id',c.id,'os_number',c.os_number,'expires_at',c.expires_at,'active_order_id',eligibility->>'active_order_id');exit;
 end if;
 end loop;
 end if;
 return jsonb_build_object('active',a,'warranty',w);
end $$;
create trigger zz_equipment_identifier_on_return after insert on public.service_orders
for each row when (new.return_root_id is not null)
execute function private.refresh_equipment_identifier_on_order();
do $$ declare r record;begin
 for r in select id from public.service_orders where return_root_id is not null order by id
 loop perform private.refresh_order_equipment_identifiers(r.id);end loop;
end $$;
commit;
