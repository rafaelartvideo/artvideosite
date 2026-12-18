begin;
alter table public.service_order_quote_photos add column quote_item_id uuid;
create index service_order_quote_photos_item_idx on public.service_order_quote_photos(organization_id,service_order_id,quote_item_id,created_at);
-- Legacy photos remain unassigned; never infer the service by its name or position.
create or replace function private.guard_quote_service_photo() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_quote public.service_order_quote_proposals%rowtype;
begin
 if new.quote_item_id is null then return new; end if;
 select * into v_quote from public.service_order_quote_proposals q where q.organization_id=new.organization_id and q.service_order_id=new.service_order_id for update;
 if not found or v_quote.status not in ('draft','renegotiation') or
    not exists(select 1 from jsonb_array_elements(v_quote.items) i where i->>'quote_item_id'=new.quote_item_id::text and i->>'item_type' in ('service','custom_service')) then
   raise exception 'O serviço não pertence ao orçamento editável.' using errcode='42501';
 end if;
 if (select count(*) from public.service_order_quote_photos p where p.organization_id=new.organization_id and p.service_order_id=new.service_order_id and p.quote_item_id=new.quote_item_id)>=20 then
   raise exception 'Limite de 20 fotos por serviço.' using errcode='22023';
 end if;
 return new;
end;
$$;
revoke all on function private.guard_quote_service_photo() from public,anon,authenticated;
create trigger guard_quote_service_photo before insert on public.service_order_quote_photos for each row execute function private.guard_quote_service_photo();
alter table public.device_capture_sessions add column quote_targets jsonb not null default '[]'::jsonb;
alter table public.device_capture_sessions drop constraint device_capture_sessions_capture_context_check;
alter table public.device_capture_sessions add constraint device_capture_sessions_capture_context_check check(capture_context in ('order','product','registration','quote'));
alter table public.device_capture_sessions add constraint device_capture_quote_targets_check check(jsonb_typeof(quote_targets)='array' and jsonb_array_length(quote_targets)<=100);
alter table public.device_capture_events add column quote_item_id uuid;
-- Enable the new print field by default in existing quotation templates.
insert into public.print_template_sections(template_id,organization_id,section_key,title,sort_order,columns,is_enabled)
select id,organization_id,'quote_service_photos','Fotos dos serviços do orçamento',90,1,true
from public.print_templates where document_type='ORCAMENTO'
on conflict(template_id,section_key) do nothing;
insert into public.print_template_fields(template_section_id,field_key,label,sort_order,is_enabled)
select s.id,'quote_service_photos.images','Fotos de cada serviço',0,true
from public.print_template_sections s join public.print_templates t on t.id=s.template_id
where t.document_type='ORCAMENTO' and s.section_key='quote_service_photos'
on conflict(template_section_id,field_key) do nothing;
commit;
