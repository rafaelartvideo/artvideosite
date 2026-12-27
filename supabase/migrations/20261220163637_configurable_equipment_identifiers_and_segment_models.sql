begin;
alter table public.technical_fields add column is_identifier boolean not null default false;
alter table public.equipment_type_technical_fields add column is_identifier boolean not null default false;
alter table public.catalog_technical_field_templates add column is_identifier boolean not null default false;

CREATE OR REPLACE FUNCTION private.sync_union_catalog_technical_fields_for_type(p_organization_id uuid, p_catalog_equipment_id uuid, p_local_type_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v record; v_field uuid; v_type text; v_issue text;
 v_previous_catalog_context text := current_setting('app.union_catalog_automatic',true);
begin
 if not exists(
   select 1 from public.organization_catalog_equipment_links l
   join public.catalog_equipment_types c on c.id=l.catalog_equipment_type_id
   where l.organization_id=p_organization_id
     and l.catalog_equipment_type_id=p_catalog_equipment_id
     and l.equipment_type_id=p_local_type_id and c.is_published and c.is_active
 ) then return; end if;
 perform set_config('app.union_catalog_automatic','on',true);
 for v in select field_key,label,field_type,required,sort_order,is_identifier
    from public.catalog_technical_field_templates
    where equipment_type_id=p_catalog_equipment_id and is_active
    order by sort_order,field_key
 loop
   v_issue:='field:'||p_catalog_equipment_id||':'||v.field_key;
   v_field:=null;v_type:=null;
   select id,field_type into v_field,v_type from public.technical_fields
    where organization_id=p_organization_id and field_key=v.field_key;
   if v_field is not null and v_type<>v.field_type then
     insert into public.organization_catalog_sync_issues(organization_id,issue_key,details)
     values(p_organization_id,v_issue,'Tipo incompatível para o campo: '||v.label)
     on conflict(organization_id,issue_key) do update set details=excluded.details,occurred_at=now();
     continue;
   end if;
   if v_field is null then
     insert into public.technical_fields(
       organization_id,field_key,label,field_type,is_active,sort_order,is_identifier
     ) values(p_organization_id,v.field_key,v.label,v.field_type,true,v.sort_order,v.is_identifier)
     on conflict(organization_id,field_key) do nothing returning id into v_field;
     if v_field is null then
       select id into v_field from public.technical_fields
       where organization_id=p_organization_id and field_key=v.field_key and field_type=v.field_type;
     end if;
   end if;
   if v_field is not null then
     insert into public.equipment_type_technical_fields(
       organization_id,equipment_type_id,technical_field_id,required,sort_order,is_identifier
     ) values(p_organization_id,p_local_type_id,v_field,v.required,v.sort_order,v.is_identifier)
     on conflict(equipment_type_id,technical_field_id) do nothing;
     delete from public.organization_catalog_sync_issues
       where organization_id=p_organization_id and issue_key=v_issue;
   end if;
 end loop;
 perform set_config('app.union_catalog_automatic',coalesce(v_previous_catalog_context,''),true);
exception when others then
 perform set_config('app.union_catalog_automatic',coalesce(v_previous_catalog_context,''),true);
 raise;
end; $function$;
CREATE OR REPLACE FUNCTION public.save_union_catalog_template_v1(p_kind text, p_id uuid, p_catalog_equipment_id uuid, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_key text := btrim(coalesce(p_payload->>'field_key',''));
  v_label text := btrim(coalesce(p_payload->>'label',''));
  v_title text := btrim(coalesce(p_payload->>'title',''));
  v_stage text := btrim(coalesce(p_payload->>'stage_code',''));
  v_type text := coalesce(p_payload->>'field_type','text');
  v_response text := coalesce(p_payload->>'response_type','conformity');
  v_order integer := coalesce((p_payload->>'sort_order')::integer,0);
  v_active boolean := coalesce((p_payload->>'is_active')::boolean,true);
  v_required boolean := coalesce((p_payload->>'required')::boolean,false);
begin
  if auth.uid() is null or not private.has_platform_permission('platform.catalog.manage') then
    raise exception 'Sem permissão para editar os templates oficiais.' using errcode='42501';
  end if;
  if not exists(select 1 from public.catalog_equipment_types where id=p_catalog_equipment_id) then
    raise exception 'Equipamento oficial não encontrado.' using errcode='P0002';
  end if;
  if v_order < 0 or v_order > 1000000 then
    raise exception 'Ordenação inválida.' using errcode='22023';
  end if;

  if p_kind='technical' then
    if v_key !~ '^[a-z0-9]+([_-][a-z0-9]+)*$' or
      length(v_label) not between 2 and 120 or v_type not in ('text','number') then
      raise exception 'Campo técnico inválido.' using errcode='22023';
    end if;
    if p_id is null then
      insert into public.catalog_technical_field_templates(
        equipment_type_id,field_key,label,field_type,required,sort_order,is_active,is_identifier)
        values(p_catalog_equipment_id,v_key,v_label,v_type,v_required,v_order,v_active,coalesce((p_payload->>'is_identifier')::boolean,false))
        returning id into v_id;
    else
      update public.catalog_technical_field_templates
        set label=v_label,field_type=v_type,required=v_required,
          is_identifier=coalesce((p_payload->>'is_identifier')::boolean,is_identifier),
          sort_order=v_order,is_active=v_active,updated_at=now()
        where id=p_id and equipment_type_id=p_catalog_equipment_id
        returning id into v_id;
    end if;
  elsif p_kind='checklist' then
    if v_stage !~ '^[a-z0-9]+([_-][a-z0-9]+)*$'
      or length(v_title) not between 2 and 180
      or v_response not in ('conformity','yes_no','confirmation','text','number')
      or coalesce(p_payload->>'photo_requirement','none') not in ('none','optional','required','required_on_failure')
      or coalesce(p_payload->>'observation_requirement','none') not in ('none','optional','required','required_on_failure') then
      raise exception 'Item de checklist inválido.' using errcode='22023';
    end if;
    if p_id is null then
      insert into public.catalog_checklist_item_templates(
        equipment_type_id,stage_code,title,description,response_type,allow_na,is_required,
        photo_requirement,observation_requirement,sort_order,is_active)
      values(p_catalog_equipment_id,v_stage,v_title,nullif(btrim(p_payload->>'description'),''),
        v_response,coalesce((p_payload->>'allow_na')::boolean,false),
        coalesce((p_payload->>'is_required')::boolean,true),
        coalesce(p_payload->>'photo_requirement','none'),
        coalesce(p_payload->>'observation_requirement','none'),v_order,v_active)
      returning id into v_id;
    else
      update public.catalog_checklist_item_templates
        set title=v_title,description=nullif(btrim(p_payload->>'description'),''),
          response_type=v_response,allow_na=coalesce((p_payload->>'allow_na')::boolean,false),
          is_required=coalesce((p_payload->>'is_required')::boolean,true),
          photo_requirement=coalesce(p_payload->>'photo_requirement','none'),
          observation_requirement=coalesce(p_payload->>'observation_requirement','none'),
          sort_order=v_order,is_active=v_active,updated_at=now()
      where id=p_id and equipment_type_id=p_catalog_equipment_id
      returning id into v_id;
    end if;
  else
    raise exception 'Tipo de template inválido.' using errcode='22023';
  end if;
  if v_id is null then
    raise exception 'Template não encontrado.' using errcode='P0002';
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Este campo técnico já existe no equipamento oficial.' using errcode='23505';
end; $function$;
CREATE OR REPLACE FUNCTION public.load_orders_reference_data_v1(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_can_order_config boolean;
  v_is_artvideo boolean;
  v_is_member boolean;
  v_employees_module boolean;
  v_can_view_employees boolean;
  v_can_manage_members boolean;
  v_customer_employee_access boolean;
begin
  if v_user_id is null then
    raise exception 'Usuário não autenticado.' using errcode = '42501';
  end if;

  v_can_order_config := private.can_read_order_operational_config(
    p_organization_id
  );

  if not v_can_order_config then
    raise exception 'Sem acesso aos dados operacionais desta empresa.' using errcode = '42501';
  end if;

  v_is_artvideo := private.is_artvideo_site_organization(p_organization_id);
  v_is_member := private.is_organization_member(p_organization_id);

  v_employees_module := private.is_organization_module_enabled(
    p_organization_id,
    'employees'
  );
  v_can_view_employees := private.has_organization_permission(
    p_organization_id,
    'employees.view'
  );
  v_can_manage_members := private.can_manage_organization(
    p_organization_id,
    'organizations.members.manage'
  );

  v_customer_employee_access :=
    private.is_organization_module_enabled(p_organization_id, 'customers')
    and private.can_access_shared_organization_resource(
      p_organization_id,
      'customers',
      'read'
    )
    and private.has_effective_organization_permission(
      p_organization_id,
      'customers.view'
    );

  return jsonb_build_object(
    'statuses',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'name', item.name,
          'color', item.color,
          'sort_order', item.sort_order
        )
        order by item.sort_order
      )
      from public.order_statuses item
      where item.organization_id = p_organization_id
    ), '[]'::jsonb),

    'situations',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'automation_key', item.automation_key,
          'name', item.name,
          'color', item.color,
          'hours', item.hours,
          'sort_order', item.sort_order
        )
        order by item.sort_order
      )
      from public.os_situations item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb),

    'services',
    case when v_is_artvideo then coalesce((
      select jsonb_agg(
        jsonb_build_object('id', item.id, 'title', item.title)
        order by item.title
      )
      from public.services item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb) else '[]'::jsonb end,

    'brands',
    case when v_is_artvideo then coalesce((
      select jsonb_agg(
        jsonb_build_object('id', item.id, 'name', item.name)
        order by item.name
      )
      from public.brands item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb) else '[]'::jsonb end,

    'products',
    case when v_is_artvideo then coalesce((
      select jsonb_agg(
        jsonb_build_object('id', item.id, 'name', item.name)
        order by item.name
      )
      from public.products item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb) else '[]'::jsonb end,

    'equipmentTypes',
    coalesce((
      select jsonb_agg(
        jsonb_build_object('id', item.id, 'name', item.name)
        order by item.sort_order, item.name
      )
      from public.equipment_types item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb),

    'equipmentBrands',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'name', item.name,
          'equipment_type_id', item.equipment_type_id
        )
        order by item.sort_order, item.name
      )
      from public.equipment_brands item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb),

    'equipmentModels',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'name', item.name,
          'equipment_brand_id', item.equipment_brand_id
        )
        order by item.sort_order, item.name
      )
      from public.equipment_models item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb),

    'technicalFields',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'field_key', item.field_key,
          'label', item.label,
          'field_type', item.field_type,
          'is_identifier',item.is_identifier,
          'is_active', item.is_active,
          'sort_order', item.sort_order
        )
        order by item.sort_order, item.label
      )
      from public.technical_fields item
      where item.organization_id = p_organization_id
    ), '[]'::jsonb),

    'technicalFieldLinks',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'equipment_type_id', link.equipment_type_id,
          'technical_field_id', link.technical_field_id,
          'required', link.required,
          'is_identifier',link.is_identifier,
          'sort_order', link.sort_order,
          'technical_field', jsonb_build_object(
            'id', field.id,
            'field_key', field.field_key,
            'label', field.label,
            'field_type', field.field_type,
            'is_identifier',field.is_identifier,
            'is_active', field.is_active,
            'sort_order', field.sort_order
          )
        )
        order by link.sort_order, link.equipment_type_id, link.technical_field_id
      )
      from public.equipment_type_technical_fields link
      join public.technical_fields field
        on field.id = link.technical_field_id
      where link.organization_id = p_organization_id
    ), '[]'::jsonb),

    'employees',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'profile_id', item.profile_id,
          'full_name', item.full_name,
          'is_active', item.is_active
        )
        order by item.full_name
      )
      from public.employees item
      where item.organization_id = p_organization_id
        and (
          (
            v_employees_module
            and (
              (item.profile_id = v_user_id and v_is_member)
              or v_can_view_employees
              or v_can_manage_members
            )
          )
          or v_customer_employee_access
        )
    ), '[]'::jsonb),

    'generalServices',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'name', item.name,
          'price', item.price,
          'price_at_completion', item.price_at_completion,
          'max_discount_percentage', item.max_discount_percentage,
          'max_discount_amount', item.max_discount_amount,
          'is_active', item.is_active,
          'sort_order', item.sort_order
        )
        order by item.sort_order, item.name
      )
      from public.general_services item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb),

    'serviceTypes',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'title', item.title,
          'description', item.description,
          'forecast_days', item.forecast_days,
          'quote_workflow_enabled', item.quote_workflow_enabled,
          'situation_flow', item.situation_flow,
          'is_disposal', item.is_disposal,
          'generates_warranty', item.generates_warranty,
          'is_active', item.is_active,
          'sort_order', item.sort_order
        )
        order by item.sort_order, item.title
      )
      from public.service_types item
      where item.organization_id = p_organization_id
        and item.is_active
    ), '[]'::jsonb),

    'serviceTypeSituations',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'service_type_id', link.service_type_id,
          'situation_id', link.situation_id,
          'use_default_hours', link.use_default_hours,
          'sla_hours', link.sla_hours,
          'sort_order', link.sort_order,
          'situation', jsonb_build_object(
            'id', situation.id,
            'name', situation.name,
            'color', situation.color,
            'hours', situation.hours,
            'is_active', situation.is_active
          )
        )
        order by link.sort_order, link.service_type_id, link.situation_id
      )
      from public.service_type_situations link
      left join public.os_situations situation
        on situation.id = link.situation_id
      where link.organization_id = p_organization_id
    ), '[]'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.add_quick_equipment_extra_fields_v1(p_organization_id uuid, p_equipment_type_id uuid, p_field_ids uuid[] DEFAULT '{}'::uuid[], p_include_serial boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_field uuid;
 v_serial uuid;
 v_type text;
 v_order integer;
begin
 if auth.uid() is null or not exists(
   select 1 from public.organization_members om
   join public.organizations o on o.id=om.organization_id
   where om.user_id=auth.uid() and om.organization_id=p_organization_id
     and om.status='active' and o.status='active'
 ) or not private.can_manage_own_operation_config(p_organization_id,'equipment','equipment.create') then
   raise exception 'Sem permissão para cadastrar campos extras.' using errcode='42501';
 end if;
 if not exists(
   select 1 from public.equipment_types t
   where t.id=p_equipment_type_id and t.organization_id=p_organization_id
 ) then
   raise exception 'Equipamento inválido para esta empresa.' using errcode='22023';
 end if;

 perform pg_advisory_xact_lock(hashtextextended(
   p_organization_id::text||':quick-fields:'||p_equipment_type_id::text,0
 ));

 for v_field in select distinct unnest(coalesce(p_field_ids,'{}'::uuid[]))
 loop
   if not exists(
     select 1 from public.technical_fields f
     where f.id=v_field and f.organization_id=p_organization_id and f.is_active
   ) then
     raise exception 'Campo extra inválido ou desativado.' using errcode='22023';
   end if;
   select coalesce(max(x.sort_order),0)+10 into v_order
   from public.equipment_type_technical_fields x where x.equipment_type_id=p_equipment_type_id;
   insert into public.equipment_type_technical_fields(
     organization_id,equipment_type_id,technical_field_id,required,sort_order,is_identifier
   ) values(p_organization_id,p_equipment_type_id,v_field,(select f.default_required from public.technical_fields f where f.id=v_field and f.organization_id=p_organization_id),v_order,(select f.is_identifier from public.technical_fields f where f.id=v_field))
   on conflict(equipment_type_id,technical_field_id) do nothing;
 end loop;

 if coalesce(p_include_serial,false) then
   select f.id,f.field_type into v_serial,v_type
   from public.technical_fields f
   where f.organization_id=p_organization_id and f.field_key='numero_serie';
   if v_serial is not null and v_type <> 'text' then
     raise exception 'O campo NÚMERO DE SÉRIE cadastrado nesta empresa precisa ser do tipo texto.'
       using errcode='22023';
   end if;

   if v_serial is null then
     insert into public.technical_fields(
       organization_id,field_key,label,field_type,is_active,sort_order,is_identifier
     ) values(p_organization_id,'numero_serie','NÚMERO DE SÉRIE','text',true,0,true)
     on conflict(organization_id,field_key) do nothing
     returning id into v_serial;
     if v_serial is null then
       select id into v_serial from public.technical_fields
         where organization_id=p_organization_id and field_key='numero_serie'
           and field_type='text';
     end if;
   else
     update public.technical_fields set label='NÚMERO DE SÉRIE',is_active=true
       where id=v_serial and organization_id=p_organization_id
         and (label is distinct from 'NÚMERO DE SÉRIE' or is_active=false);
   end if;
   if v_serial is null then
     raise exception 'Não foi possível preparar o campo NÚMERO DE SÉRIE.'
       using errcode='22023';
   end if;

   insert into public.equipment_type_technical_fields(
     organization_id,equipment_type_id,technical_field_id,required,sort_order,is_identifier
   ) values(p_organization_id,p_equipment_type_id,v_serial,(select f.default_required from public.technical_fields f where f.id=v_serial and f.organization_id=p_organization_id),-10,true)
   on conflict(equipment_type_id,technical_field_id) do nothing;
 end if;
end; $function$;

-- New official templates and existing linked fields receive sensible defaults.
select set_config('app.union_catalog_automatic','on',true);
update public.catalog_technical_field_templates f set is_identifier=true
from public.catalog_equipment_types t where t.id=f.equipment_type_id and f.is_active
and ((t.code='celular' and f.field_key='imei')
 or (t.code in ('automovel','motocicleta','utilitario-leve') and f.field_key='chassi')
 or (t.code not in ('celular','automovel','motocicleta','utilitario-leve') and f.field_key='numero_serie'));
update public.technical_fields set is_identifier=true where field_key in ('numero_serie','imei','chassi');
update public.equipment_type_technical_fields l set is_identifier=true
from public.technical_fields f where f.id=l.technical_field_id and f.organization_id=l.organization_id
and f.field_key='numero_serie';
update public.equipment_type_technical_fields l set is_identifier=true
from public.organization_catalog_equipment_links x
join public.catalog_technical_field_templates t on t.equipment_type_id=x.catalog_equipment_type_id and t.is_identifier
join public.technical_fields f on f.organization_id=x.organization_id and f.field_key=t.field_key
where l.organization_id=x.organization_id and l.equipment_type_id=x.equipment_type_id and l.technical_field_id=f.id;
-- Local standalone IMEI and chassis links also represent physical assets.
update public.equipment_type_technical_fields l set is_identifier=true
from public.technical_fields f where f.id=l.technical_field_id and f.organization_id=l.organization_id
and f.field_key in ('imei','chassi');

create table private.order_equipment_identifiers (
 order_id uuid not null references public.service_orders(id) on delete cascade,
 organization_id uuid not null, technical_field_id uuid not null, field_key text not null,
 normalized_value text not null, active boolean not null,
 primary key(order_id,technical_field_id));
alter table private.order_equipment_identifiers enable row level security;
revoke all on private.order_equipment_identifiers from public,anon,authenticated,service_role;
create unique index order_equipment_identifiers_one_active
 on private.order_equipment_identifiers(organization_id,field_key,normalized_value) where active;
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
 where v.service_order_id=o.id and v.organization_id=o.organization_id and f.field_key<>'numero_serie'
 and (f.field_key<>'imei' or n.value ~ '^[0-9]{15}$')
 and length(n.value) between 2 and 200 and n.value not in ('NÃO INFORMADO','NAO INFORMADO','SEM SÉRIE','SEM SERIE','N/A','N/D','-','0');
exception when unique_violation then
 raise exception 'Este identificador já possui uma OS aberta. Acesse o atendimento existente.' using errcode='23505';
end $$;
revoke all on function private.refresh_order_equipment_identifiers(uuid) from public,anon,authenticated,service_role;
create function private.refresh_equipment_identifier_on_value()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then perform private.refresh_order_equipment_identifiers(old.service_order_id);return old;end if;
 if tg_op='UPDATE' and old.service_order_id<>new.service_order_id then perform private.refresh_order_equipment_identifiers(old.service_order_id);end if;
 perform private.refresh_order_equipment_identifiers(new.service_order_id);return new;
end $$;
revoke all on function private.refresh_equipment_identifier_on_value() from public,anon,authenticated,service_role;
create trigger zz_equipment_identifier_on_value after insert or update or delete on public.service_order_technical_values
for each row execute function private.refresh_equipment_identifier_on_value();
create function private.refresh_equipment_identifier_on_order()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform private.refresh_order_equipment_identifiers(new.id);return new;
end $$;
revoke all on function private.refresh_equipment_identifier_on_order() from public,anon,authenticated,service_role;
create trigger zz_equipment_identifier_on_order after update of completed_at,cancelled_at,equipment_type_id on public.service_orders
for each row when (old.completed_at is distinct from new.completed_at or old.cancelled_at is distinct from new.cancelled_at or old.equipment_type_id is distinct from new.equipment_type_id)
execute function private.refresh_equipment_identifier_on_order();
create function private.refresh_equipment_identifier_on_link()
returns trigger language plpgsql security definer set search_path='' as $$
declare v record; k uuid; t uuid; org uuid;
begin
 if tg_op='DELETE' then
  if not old.is_identifier then return old; end if;
  k:=old.technical_field_id;t:=old.equipment_type_id;org:=old.organization_id;
 else
  if tg_op='INSERT' and not new.is_identifier then return new; end if;
  if tg_op='UPDATE' and old.is_identifier=new.is_identifier then return new; end if;
  k:=new.technical_field_id;t:=new.equipment_type_id;org:=new.organization_id;
 end if;
 for v in select distinct o.id from public.service_orders o join public.service_order_technical_values tv on tv.service_order_id=o.id
 where o.organization_id=org and o.equipment_type_id=t and tv.technical_field_id=k order by o.id loop
  perform private.refresh_order_equipment_identifiers(v.id);
 end loop;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function private.refresh_equipment_identifier_on_link() from public,anon,authenticated,service_role;
create trigger zz_equipment_identifier_on_link after insert or update or delete on public.equipment_type_technical_fields
for each row execute function private.refresh_equipment_identifier_on_link();
do $$ declare v record; begin
 for v in select distinct o.id from public.service_orders o join public.service_order_technical_values tv on tv.service_order_id=o.id
 join public.equipment_type_technical_fields l on l.organization_id=o.organization_id and l.equipment_type_id=o.equipment_type_id and l.technical_field_id=tv.technical_field_id
 join public.technical_fields f on f.id=l.technical_field_id
 where l.is_identifier and f.field_key<>'numero_serie' order by o.id
 loop perform private.refresh_order_equipment_identifiers(v.id);end loop;
end $$;

create function public.find_active_equipment_identifier_v1(p_organization_id uuid,p_customer_id uuid,p_field_id uuid,p_value text,p_check_warranty boolean default true)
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
 from public.service_orders o join public.service_order_technical_values v on v.service_order_id=o.id and v.organization_id=o.organization_id
 where o.organization_id=p_organization_id and o.customer_id=p_customer_id and o.completed_at is null and o.cancelled_at is null
 and v.technical_field_id=p_field_id and upper(btrim(coalesce(v.value_text,v.value_number::text,'')))=n
 order by o.created_at desc,o.id limit 1;
 if a is not null then return jsonb_build_object('active',a,'warranty',null);end if;
 if p_check_warranty and private.has_effective_organization_permission(p_organization_id,'orders.create') then
 for c in select o.id,o.os_number,wc.expires_at from public.service_orders o
 join public.service_order_technical_values v on v.service_order_id=o.id and v.organization_id=o.organization_id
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
revoke all on function public.find_active_equipment_identifier_v1(uuid,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.find_active_equipment_identifier_v1(uuid,uuid,uuid,text,boolean) to authenticated;

-- Use only model labels from the explicitly selected Artvideo catalogue, not customer or OS data.
insert into public.catalog_models(equipment_type_id,brand_id,name,normalized_name,is_active)
select distinct on (bl.catalog_equipment_type_id,bl.catalog_brand_id,lower(public.normalize_visual_text(m.name)))
 bl.catalog_equipment_type_id,bl.catalog_brand_id,btrim(m.name),lower(public.normalize_visual_text(m.name)),true
from public.organization_catalog_brand_links bl
join public.organizations org on org.id=bl.organization_id and org.slug='artvideo'
join public.catalog_equipment_brands eb on eb.equipment_type_id=bl.catalog_equipment_type_id and eb.brand_id=bl.catalog_brand_id
join public.equipment_models m on m.organization_id=bl.organization_id and m.equipment_brand_id=bl.equipment_brand_id
where m.is_active and length(btrim(m.name)) between 3 and 70 and m.name ~ '[0-9]' and m.name !~* '(teste|desconhecido|informado|série|serie|sem modelo|outros|provisório|provisorio)'
order by bl.catalog_equipment_type_id,bl.catalog_brand_id,lower(public.normalize_visual_text(m.name)),m.name
on conflict(equipment_type_id,brand_id,normalized_name) do nothing;

insert into public.catalog_models(equipment_type_id,brand_id,name,normalized_name,is_active)
select t.id,b.id,v.model,lower(public.normalize_visual_text(v.model)),true
from (values
 ('aspirador-de-po','Electrolux','EAS30'),('ferro-de-passar','Electrolux','SIE60'),('som-caixa-de-som','LG','RN7'),('caixa-de-som','LG','RN9'),
 ('ar-condicionado-de-janela','Consul','CCB07FB'),('ar-condicionado-de-janela','Consul','CCB07GB'),
 ('ar-condicionado-portatil','Midea','MPH-12CRV1'),('ar-condicionado-portatil','Midea','MPPA-12CRV1'),
 ('ar-condicionado-split','LG','S4-Q12JA315'),('cortina-de-ar','Elgin','45CAD3009002'),
 ('controlador-de-carga','Growatt','SC 4860-MPV'),('controlador-de-carga','Growatt','SC 48120-MPV'),
 ('bateria-solar','BYD','Battery-Box Premium HVS 5.1'),
 ('inversor-solar','Growatt','SPF 5000 ES'),('inversor-solar','Fronius','Primo 5.0-1'),
 ('painel-solar','Canadian Solar','CS6W-550MS'),
 ('automovel','Chevrolet','Onix'),('automovel','Fiat','Argo'),('automovel','Volkswagen','Polo'),
 ('automovel','Toyota','Corolla'),('automovel','Honda','Civic'),('automovel','Hyundai','HB20'),
 ('automovel','Renault','Kwid'),('automovel','Jeep','Renegade'),('automovel','Nissan','Versa'),
 ('utilitario-leve','Fiat','Strada'),('utilitario-leve','Toyota','Hilux'),('utilitario-leve','Ford','Ranger'),
 ('utilitario-leve','Chevrolet','S10'),('utilitario-leve','Volkswagen','Saveiro'),
 ('motocicleta','Honda','CG 160'),('motocicleta','Honda','Biz 125'),('motocicleta','Yamaha','Fazer FZ25'),
 ('tablet','Apple','iPad (10ª geração)'),('tablet','Samsung','Galaxy Tab A9'),('tablet','Samsung','Galaxy Tab S9'),
 ('smartwatch','Apple','Apple Watch Series 9'),('smartwatch','Samsung','Galaxy Watch6'),
 ('fone-de-ouvido','Apple','AirPods Pro (2ª geração)'),('fone-de-ouvido','Samsung','Galaxy Buds2 Pro'),
 ('desktop','Dell','OptiPlex 7010'),('all-in-one','Dell','Inspiron 24 5420'),
 ('impressora','Epson','EcoTank L3250'),('impressora','HP','DeskJet 2774'),
 ('monitor','LG','24MP400'),('roteador','Intelbras','RF 1200'),('nobreak','APC','Back-UPS 600')
 ) v(code,brand,model)
join public.catalog_equipment_types t on t.code=v.code
join public.catalog_brands b on lower(b.name)=lower(v.brand)
join public.catalog_equipment_brands eb on eb.equipment_type_id=t.id and eb.brand_id=b.id
on conflict(equipment_type_id,brand_id,normalized_name) do nothing;
commit;
