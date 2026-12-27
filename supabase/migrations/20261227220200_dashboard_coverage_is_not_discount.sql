-- Painel: cobertura (retorno em garantia, cortesia ou atendimento sem cobrança ao cliente,
-- como a garantia do fabricante) não conta como desconto comercial.
-- Definição vigente em produção em 27/12/2026 com essa única mudança. Somente leitura de dados.
-- Rollback: recriar a função trocando o CASE de 'discount_amount' por service_order.discount_amount.
CREATE OR REPLACE FUNCTION public.load_admin_dashboard_overview_v3(p_organization_id uuid, p_period_days integer, p_orders boolean, p_registrations boolean, p_inventory boolean, p_inventory_costs boolean, p_agenda boolean, p_quotes boolean, p_order_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_order_before_id uuid DEFAULT NULL::uuid, p_registration_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_registration_before_id uuid DEFAULT NULL::uuid, p_page_size integer DEFAULT 60)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'orders', case when p_orders then coalesce((
      select jsonb_agg(row_data order by (row_data->>'created_at')::timestamptz desc, (row_data->>'id')::uuid desc)
      from (
        select jsonb_build_object(
          'id', service_order.id,
          'os_number', service_order.os_number,
          'customer_id', service_order.customer_id,
          'quote_request_id', service_order.quote_request_id,
          'technician_id', service_order.technician_id,
          'created_at', service_order.created_at,
          'updated_at', service_order.updated_at,
          'completed_at', service_order.completed_at,
          'solved_at', service_order.solved_at,
          'final_total', service_order.final_total,
          'discount_amount', CASE
            WHEN service_order.discount_amount IS NULL THEN NULL
            WHEN service_order.return_root_id IS NOT NULL
              AND service_order.return_classification IN ('covered','courtesy') THEN 0
            WHEN EXISTS (
              SELECT 1 FROM public.service_types coverage_type
              WHERE coverage_type.id = service_order.service_type_id
                AND coverage_type.organization_id = p_organization_id
                AND coverage_type.charge_customer = false
            ) THEN 0
            ELSE service_order.discount_amount END,
          'order_status', case when status.id is null then null else jsonb_build_object('name', status.name, 'color', status.color) end,
          'situation', case when situation.id is null then null else jsonb_build_object('name', situation.name, 'color', situation.color) end,
          'customer', case when customer.id is null then null else jsonb_build_object('full_name', customer.full_name) end,
          'technician', case when technician.id is null then null else jsonb_build_object('id', technician.id, 'full_name', technician.full_name) end,
          'technician_links', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'employee_id', link.employee_id,
                'employee', case when employee.id is null then null else jsonb_build_object('id', employee.id, 'full_name', employee.full_name) end
              )
            )
            from public.service_order_technicians link
            left join public.employees employee
              on employee.id = link.employee_id
             and employee.organization_id = p_organization_id
            where link.service_order_id = service_order.id
              and link.organization_id = p_organization_id
          ), '[]'::jsonb)
        ) as row_data
        from (
          select *
          from public.service_orders
          where organization_id = p_organization_id
            and (p_order_before_at is null or
              (p_order_before_id is not null and (created_at, id) < (p_order_before_at, p_order_before_id)))
          order by created_at desc, id desc
          limit least(greatest(coalesce(p_page_size,60),1),100)
        ) service_order
        left join public.order_statuses status
          on status.id = service_order.status_id
         and status.organization_id = p_organization_id
        left join public.os_situations situation
          on situation.id = service_order.situation_id
         and situation.organization_id = p_organization_id
        left join public.customers customer
          on customer.id = service_order.customer_id
         and customer.organization_id = p_organization_id
        left join public.employees technician
          on technician.id = service_order.technician_id
         and technician.organization_id = p_organization_id
        where service_order.organization_id = p_organization_id
        order by service_order.created_at desc
        limit 2000
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,

    'registrations', case when p_registrations then coalesce((
      select jsonb_agg(row_data order by (row_data->>'created_at')::timestamptz desc, (row_data->>'id')::uuid desc)
      from (
        select jsonb_build_object(
          'id', entity.id,
          'name', entity.name,
          'person_type', entity.person_type,
          'is_active', entity.is_active,
          'created_at', entity.created_at,
          'roles', coalesce((
            select jsonb_agg(jsonb_build_object('role', role.role, 'is_active', role.is_active))
            from public.entity_roles role
            where role.entity_id = entity.id
          ), '[]'::jsonb)
        ) as row_data
        from (
          select *
          from public.entities
          where organization_id = p_organization_id
            and (p_registration_before_at is null or
              (p_registration_before_id is not null and (created_at, id) < (p_registration_before_at, p_registration_before_id)))
          order by created_at desc, id desc
          limit least(greatest(coalesce(p_page_size,60),1),100)
        ) entity
        where entity.organization_id = p_organization_id
        order by entity.created_at desc
        limit 2000
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end,

    'inventory', case when p_inventory then coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', item.id,
          'name', item.name,
          'sku', item.sku,
          'unit', item.unit,
          'quantity', item.quantity,
          'min_quantity', item.min_quantity,
          'average_cost', case when p_inventory_costs then item.average_cost else null end,
          'is_active', item.is_active
        )
        order by item.name
      )
      from (
        select *
        from public.inventory_items
        where organization_id = p_organization_id
        order by name
        limit 2000
      ) item
    ), '[]'::jsonb) else '[]'::jsonb end,

    'appointments', case when p_agenda then coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', appointment.id,
          'appointment_date', appointment.appointment_date,
          'period', appointment.period,
          'start_time', appointment.start_time,
          'is_return', appointment.is_return,
          'customer', case when customer.id is null then null else jsonb_build_object('full_name', customer.full_name) end,
          'situation', case when situation.id is null then null else jsonb_build_object('name', situation.name, 'color', situation.color) end
        )
        order by appointment.appointment_date, appointment.start_time nulls last
      )
      from (
        select *
        from public.appointments
        where organization_id = p_organization_id
          and appointment_date >= current_date
          and appointment_date <= current_date + greatest(7, greatest(1, p_period_days))
        order by appointment_date, start_time nulls last
        limit 1000
      ) appointment
      left join public.customers customer
        on customer.id = appointment.customer_id
       and customer.organization_id = p_organization_id
      left join public.appointment_situations situation
        on situation.id = appointment.situation_id
       and situation.organization_id = p_organization_id
    ), '[]'::jsonb) else '[]'::jsonb end,

    'quotes', case when p_quotes then coalesce((
      select jsonb_agg(row_data order by (row_data->>'created_at')::timestamptz desc)
      from (
        select jsonb_build_object(
          'id', quote.id,
          'protocol', quote.protocol,
          'customer_id', quote.customer_id,
          'created_at', quote.created_at,
          'estimated_price', quote.estimated_price,
          'final_price', quote.final_price,
          'request_status', case when status.id is null then null else jsonb_build_object('name', status.name, 'color', status.color) end,
          'customer', case when customer.id is null then null else jsonb_build_object('full_name', customer.full_name) end,
          'service', case when service.id is null then null else jsonb_build_object('title', service.title) end,
          'brand', case when brand.id is null then null else jsonb_build_object('name', brand.name) end
        ) as row_data
        from public.quote_requests quote
        left join public.request_statuses status
          on status.id = quote.status_id
         and status.organization_id = p_organization_id
        left join public.customers customer
          on customer.id = quote.customer_id
         and customer.organization_id = p_organization_id
        left join public.services service
          on service.id = quote.service_id
         and service.organization_id = p_organization_id
        left join public.brands brand
          on brand.id = quote.brand_id
         and brand.organization_id = p_organization_id
        where quote.organization_id = p_organization_id
        order by quote.created_at desc
        limit 2000
      ) rows
    ), '[]'::jsonb) else '[]'::jsonb end
  );
$function$;
