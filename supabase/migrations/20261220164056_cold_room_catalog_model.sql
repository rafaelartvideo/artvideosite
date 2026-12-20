begin;
-- Example documented in public IFS procurement record 05201/2024.
insert into public.catalog_models(equipment_type_id,brand_id,name,normalized_name,is_active)
select t.id,b.id,'ECB 25 16 T',lower(public.normalize_visual_text('ECB 25 16 T')),true
from public.catalog_equipment_types t join public.catalog_equipment_brands eb on eb.equipment_type_id=t.id
join public.catalog_brands b on b.id=eb.brand_id where t.code='camara-fria' and b.name='Elgin'
on conflict(equipment_type_id,brand_id,normalized_name) do nothing;
commit;
