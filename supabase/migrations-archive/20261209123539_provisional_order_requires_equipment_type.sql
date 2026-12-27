-- O tipo de equipamento é o dado mínimo para uma OS provisória.
alter table public.service_orders
  add constraint service_orders_provisional_requires_equipment_type
  check (cardinality(equipment_provisional_fields)=0 or equipment_type_id is not null);
