CREATE OR REPLACE FUNCTION private.permission_required_module_keys(p_key text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
select case
 when p_key in ('notifications.view','notifications.personal.view','notifications.personal.receive') then array[]::text[]
 when p_key like 'notifications.orders.%' or p_key like 'notifications.technician.%' then array['orders']
 when p_key like 'notifications.customers.%' then array['customers']
 when p_key like 'notifications.quotes.%' then array['quotes']
 when p_key like 'notifications.agenda.%' then array['agenda']
 when p_key like 'notifications.work_items.%' then array['work_items']
 when p_key like 'notifications.inventory.%' then array['inventory','products']
 when p_key like 'notifications.pdv.%' then array['pdv']
 when p_key like 'notifications.finance.%' then array['finance']
 when p_key like 'notifications.site.%' then array['site_categories','site_brands','site_services','site_settings']
 when p_key like 'notifications.%' then array[]::text[]
 when p_key='organizations.audit.view' then array[]::text[]
 when p_key like 'dashboard.%' then array['dashboard']
 when p_key like 'customer_requests.%' or p_key like 'customers.requests.%' then array['customer_requests']
 when p_key like 'customers.%' or p_key like 'registrations.%' then array['customers']
 when p_key like 'employees.%' or p_key like 'roles.%' or p_key like 'users.%' then array['employees']
 when p_key like 'agenda.%' then array['agenda']
 when p_key like 'technician_panel.%' then array['orders']
 when p_key like 'field_tracking.%' then array['field_tracking']
 when p_key like 'inventory.%' or p_key like 'products.%' then array['inventory','products']
 when p_key like 'pdv.%' then array['pdv']
 when p_key like 'finance.%' then array['finance']
 when p_key like 'equipment.%' then array['equipment']
 when p_key like 'checklists.%' then array['checklists']
 when p_key like 'general_services.%' then array['services']
 when p_key like 'service_types.%' then array['service_types']
 when p_key like 'situations.%' then array['order_situations']
 when p_key like 'order_statuses.%' then array['order_statuses']
 when p_key like 'documents.%' then array['documents']
 when p_key like 'quotes.%' then array['quotes']
 when p_key like 'settings.%' or p_key like 'terms.%' then array['company_settings']
 when p_key like 'categories.%' then array['site_categories']
 when p_key like 'brands.%' then array['site_brands']
 when p_key like 'services.%' or p_key like 'filters.%' then array['site_services']
 when p_key like 'site_settings.%' or p_key like 'contact.%' then array['site_settings']
 when p_key like 'site.%' then array['site_categories','site_brands','site_services','site_settings']
 when p_key='tools.view' then array['field_tracking','queue','pbx','marketplace','ai','sac_digital']
 when p_key='tools.anatel.view' then array[]::text[]
 when p_key in ('tools.sac_digital.use','tools.uniq.use') then array[]::text[]
 when p_key like 'queue.%' then array['queue']
 when p_key like 'pbx.%' then array['pbx']
 when p_key like 'marketplace.%' then array['marketplace']
 when p_key like 'ai.%' then array['ai']
 when p_key like 'sac_digital.%' then array['sac_digital']
 when p_key like 'operation.%' then array[
   'customers','customer_requests','orders','agenda','inventory','products','equipment',
   'checklists','services','service_types','order_situations','order_statuses',
   'documents','quotes','employees','company_settings','finance','pdv'
 ]
 when p_key like 'internal_chat.%' then array[]::text[] else array[split_part(p_key,'.',1)]
end;
$function$;
insert into public.permissions (key,label,description,module_name,sort_order) values ('tools.anatel.view','Visualizar Anatel','Permite visualizar e abrir o atalho de consulta de IMEI na central de Ferramentas.','Ferramentas — Anatel',5002) on conflict (key) do nothing;
