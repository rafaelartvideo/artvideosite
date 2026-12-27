-- Enable optional photo fields on the configured equipment-entry model only.
-- Preserve all existing choices and organization boundaries.
with target as (
  select s.id, coalesce((select max(f.sort_order) from public.print_template_fields f where f.template_section_id=s.id),-1) as last_sort
  from public.print_templates t
  join public.print_template_sections s on s.template_id=t.id and s.organization_id=t.organization_id
  where t.document_type='OS' and lower(btrim(t.name))='ordem de serviço de entrada de equipamento'
    and t.is_active and s.section_key='equipment' and s.is_enabled
), choices(field_key,label,ordinal) as (
  values ('equipment.label_photo','Foto da etiqueta',1), ('equipment.symptom_photo','Foto do sintoma',2)
)
insert into public.print_template_fields(template_section_id,field_key,label,sort_order,is_enabled,settings)
select t.id,c.field_key,c.label,t.last_sort+c.ordinal,true,'{}'::jsonb
from target t cross join choices c
where not exists(select 1 from public.print_template_fields f where f.template_section_id=t.id and f.field_key=c.field_key);

-- Use the same defaults when new segments are provisioned.
update private.union_segment_document_blueprints b
set sections=(
  select jsonb_agg(
    case when s.value->>'section_key'='equipment' then
      jsonb_set(s.value,'{fields}',coalesce(s.value->'fields','[]'::jsonb) || coalesce((
        select jsonb_agg(jsonb_build_object('field_key',v.field_key,'label',v.label,'sort_order',
          coalesce((select max((f.value->>'sort_order')::int) from jsonb_array_elements(s.value->'fields') f),-1)+v.ordinal,
          'is_enabled',true,'settings','{}'::jsonb) order by v.ordinal)
        from (values ('equipment.label_photo','Foto da etiqueta',1),('equipment.symptom_photo','Foto do sintoma',2)) v(field_key,label,ordinal)
        where not exists(select 1 from jsonb_array_elements(s.value->'fields') f where f.value->>'field_key'=v.field_key)
      ),'[]'::jsonb))
    else s.value end order by s.ordinality)
  from jsonb_array_elements(b.sections) with ordinality s(value,ordinality)
)
where b.document_type='OS' and lower(btrim(b.template_config->>'name'))='ordem de serviço de entrada de equipamento';
