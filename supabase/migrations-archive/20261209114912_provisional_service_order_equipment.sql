-- Provisional equipment is an explicit exception to creation only.
-- Existing orders, media links and immutable serials keep their normal rules.
alter table public.service_orders
  add column if not exists equipment_provisional_fields text[] not null default '{}'::text[],
  add column if not exists equipment_received_at timestamptz,
  add column if not exists equipment_received_by uuid;

create or replace function private.assert_provisional_equipment_complete(p_order public.service_orders)
returns void language plpgsql security definer set search_path='' as $f$
declare
  v_field text;
  v_rules jsonb;
  v_rule jsonb;
  v_count int;
  v_min int;
begin
  if cardinality(p_order.equipment_provisional_fields)=0 then return; end if;
  v_rules:=private.effective_order_rules_v1(p_order.organization_id,p_order.service_type_id,p_order.equipment_type_id);
  foreach v_field in array array['equipment_type_id','equipment_brand_id','equipment_model_id','serial_number','accessories','equipment_condition']
  loop
    v_rule:=v_rules->'fields'->v_field;
    if (v_field=any(p_order.equipment_provisional_fields)
       or (v_rule->>'mode'='required' and coalesce(v_rule->>'stage','create')='create'))
       and nullif(btrim(coalesce(to_jsonb(p_order)->>v_field,'')),'') is null then
      raise exception 'Complete o dado real do equipamento: %.',v_field using errcode='22023';
    end if;
  end loop;
  foreach v_field in array array['label','equipment']
  loop
    v_rule:=v_rules->'photos'->v_field;
    if ('photo_'||v_field)=any(p_order.equipment_provisional_fields)
      or (v_rule->>'mode'='required' and coalesce(v_rule->>'stage','create')='create') then
      v_min:=case when v_rule->>'mode'='required' then greatest(1,least(20,coalesce((v_rule->>'minCount')::int,1))) else 1 end;
      select count(*) into v_count from public.service_order_media sm
      join public.media m on m.id=sm.media_id and m.organization_id=p_order.organization_id
      where sm.service_order_id=p_order.id and sm.organization_id=p_order.organization_id
        and m.storage_path is not null
        and (case when v_field='label' then sm.sort_order>=500 and sm.sort_order<1000 else sm.sort_order>=0 and sm.sort_order<500 end);
      if v_count<v_min then
        raise exception 'Adicione a foto real: %.',case when v_field='label' then 'etiqueta' else 'equipamento' end using errcode='22023';
      end if;
    end if;
  end loop;
  select tf.label into v_field
  from public.equipment_type_technical_fields l
  join public.technical_fields tf on tf.id=l.technical_field_id and tf.organization_id=p_order.organization_id
  where l.organization_id=p_order.organization_id and l.equipment_type_id=p_order.equipment_type_id
    and tf.is_active is distinct from false
    and (l.required or ('technical:'||tf.id::text)=any(p_order.equipment_provisional_fields))
    and (case when tf.field_key='numero_serie' then nullif(btrim(coalesce(p_order.serial_number,'')),'') is null
      else not exists(select 1 from public.service_order_technical_values tv
        where tv.organization_id=p_order.organization_id and tv.service_order_id=p_order.id
          and tv.technical_field_id=tf.id and (nullif(btrim(coalesce(tv.value_text,'')),'') is not null or tv.value_number is not null)) end)
  limit 1;
  if v_field is not null then raise exception 'Complete o campo técnico: %.',v_field using errcode='22023'; end if;
end;
$f$;
revoke all on function private.assert_provisional_equipment_complete(public.service_orders) from public,anon,authenticated;

create or replace function private.guard_order_provisional_equipment()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
  if tg_op='INSERT' then
    if new.equipment_received_at is not null or new.equipment_received_by is not null then
      raise exception 'Registre o recebimento somente após abrir a OS.' using errcode='22023';
    end if;
    if cardinality(new.equipment_provisional_fields)=0 then return new; end if;
    if cardinality(new.equipment_provisional_fields)>100
      or not ('receipt'=any(new.equipment_provisional_fields))
      or exists(select 1 from unnest(new.equipment_provisional_fields) f where f is null or
        (f not in ('equipment_type_id','equipment_brand_id','equipment_model_id','serial_number','accessories','equipment_condition','photo_label','photo_equipment','receipt')
          and f !~ '^technical:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'))
      or new.return_root_id is not null or new.completed_at is not null or new.is_solved is true
      or exists(select 1 from public.service_types st where st.id=new.service_type_id and st.organization_id=new.organization_id and st.is_disposal)
      then raise exception 'Pendências provisórias inválidas para esta OS.' using errcode='22023'; end if;
    if (select auth.uid()) is null or not private.has_effective_organization_permission(new.organization_id,'orders.create') then
      raise exception 'Sem permissão para criar OS provisória.' using errcode='42501';
    end if;
    return new;
  end if;
  if new.equipment_provisional_fields is distinct from old.equipment_provisional_fields then
    raise exception 'O registro original de dados provisórios não pode ser alterado.' using errcode='42501';
  end if;
  if new.equipment_received_at is not distinct from old.equipment_received_at and new.equipment_received_by is not distinct from old.equipment_received_by then return new; end if;
  if old.equipment_received_at is not null or new.equipment_received_at is null or cardinality(old.equipment_provisional_fields)=0
    or new.equipment_received_by is distinct from old.equipment_received_by
    or old.completed_at is not null or old.cancelled_at is not null or old.is_solved is true
    or (select auth.uid()) is null or not private.has_effective_organization_permission(old.organization_id,'orders.edit') then
    raise exception 'Recebimento não autorizado.' using errcode='42501';
  end if;
  perform private.assert_provisional_equipment_complete(new);
  new.equipment_received_at:=now();
  new.equipment_received_by:=(select auth.uid());
  return new;
end;
$f$;
revoke all on function private.guard_order_provisional_equipment() from public,anon,authenticated;
drop trigger if exists aab_guard_order_provisional_equipment on public.service_orders;
create trigger aab_guard_order_provisional_equipment
before insert or update of equipment_provisional_fields,equipment_received_at,equipment_received_by on public.service_orders
for each row execute function private.guard_order_provisional_equipment();

-- Patch the existing atomic RPC without replacing its other current integrations.
do $f$
declare d text; old_part text; new_part text;
begin
  select pg_get_functiondef('public.create_service_order_atomic(uuid,uuid,jsonb,uuid[],uuid[],jsonb,jsonb)'::regprocedure) into d;
  old_part:=E'    equipment_type_id,\n    equipment_brand_id,';
  new_part:=E'    equipment_provisional_fields,\n    equipment_type_id,\n    equipment_brand_id,';
  if position(old_part in d)=0 then raise exception 'Atomic create: unexpected column list'; end if;
  d:=replace(d,old_part,new_part);
  old_part:=E'    v_source.equipment_type_id,\n    v_source.equipment_brand_id,';
  new_part:=E'    coalesce(v_source.equipment_provisional_fields,''{}''::text[]),\n    v_source.equipment_type_id,\n    v_source.equipment_brand_id,';
  if position(old_part in d)=0 then raise exception 'Atomic create: unexpected values list'; end if;
  execute replace(d,old_part,new_part);
end;
$f$;

-- Only an explicitly declared provisional field may bypass creation rules.
-- Completion and starting work require confirmed receipt, real information and real media.
do $f$
declare d text; old_part text;
begin
  select pg_get_functiondef('private.validate_order_rules_v1(uuid,uuid,text,jsonb)'::regprocedure) into d;
  old_part:=E'  if v_level=-1 then raise exception ''Etapa inválida.'' using errcode=''22023''; end if;';
  if position(old_part in d)=0 then raise exception 'Order validation: unexpected stage check'; end if;
  d:=replace(d,old_part,old_part||E'\n  if p_stage<>''create'' and cardinality(v_order.equipment_provisional_fields)>0 then\n    if v_order.equipment_received_at is null then raise exception ''Registre o recebimento do equipamento antes de prosseguir.'' using errcode=''22023''; end if;\n    perform private.assert_provisional_equipment_complete(v_order);\n  end if;');
  old_part:=E'    and nullif(trim(coalesce(v_payload->>f.key,'''')),'''') is null';
  if position(old_part in d)=0 then raise exception 'Order validation: unexpected field check'; end if;
  d:=replace(d,old_part,E'    and not (p_stage=''create'' and f.key=any(v_order.equipment_provisional_fields) and f.key in (''equipment_type_id'',''equipment_brand_id'',''equipment_model_id'',''serial_number'',''accessories''))\n'||old_part);
  old_part:=E'    and v_label<greatest';
  if position(old_part in d)=0 then raise exception 'Order validation: unexpected label check'; end if;
  d:=replace(d,old_part,E'    and not (p_stage=''create'' and ''photo_label''=any(v_order.equipment_provisional_fields))\n'||old_part);
  old_part:=E'    and v_equipment<greatest';
  if position(old_part in d)=0 then raise exception 'Order validation: unexpected photo check'; end if;
  execute replace(d,old_part,E'    and not (p_stage=''create'' and ''photo_equipment''=any(v_order.equipment_provisional_fields))\n'||old_part);
end;
$f$;

-- Preserve serial ownership and open-order uniqueness. Never manufacture a serial
-- or a customer equipment record solely to represent an unreceived device.
do $f$
declare d text; old_part text;
begin
  select replace(pg_get_functiondef('private.assign_service_order_customer_equipment()'::regprocedure),E'\r\n',E'\n') into d;
  old_part:=E'     and new.serial_number is distinct from old.serial_number then';
  if position(old_part in d)=0 then raise exception 'Equipment identity: unexpected serial guard'; end if;
  d:=replace(d,old_part,E'     and new.serial_number is distinct from old.serial_number\n     and not (old.serial_number is null and new.serial_number is not null\n       and cardinality(old.equipment_provisional_fields)>0 and old.equipment_received_at is null\n       and old.completed_at is null and old.cancelled_at is null and old.is_solved is not true\n       and private.has_effective_organization_permission(old.organization_id,''orders.edit'')) then');
  old_part:=E'  v_has_equipment_data :=';
  if position(old_part in d)=0 then raise exception 'Equipment identity: unexpected linkage'; end if;
  d:=replace(d,old_part,E'  if cardinality(new.equipment_provisional_fields)>0 and new.equipment_received_at is null and v_serial is null then\n    if tg_op=''INSERT'' then new.customer_equipment_id:=null; return new; end if;\n    if old.customer_equipment_id is null then new.customer_equipment_id:=null; return new; end if;\n  end if;\n\n'||old_part);
  execute d;
end;
$f$;
drop trigger if exists service_orders_assign_customer_equipment on public.service_orders;
create trigger service_orders_assign_customer_equipment
before insert or update of organization_id,customer_id,equipment_type_id,equipment_brand_id,equipment_model_id,serial_number,customer_equipment_id,equipment_received_at
on public.service_orders for each row execute function private.assign_service_order_customer_equipment();

notify pgrst, 'reload schema';
