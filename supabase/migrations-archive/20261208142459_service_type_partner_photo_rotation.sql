begin;
alter table public.service_types add column if not exists default_partner_id uuid;
alter table public.service_types add constraint service_types_default_partner_org_fk
 foreign key (organization_id,default_partner_id) references public.entities(organization_id,id) on delete restrict;

create or replace function private.validate_service_type_default_partner()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.default_partner_id is null then return new; end if;
 if tg_op='UPDATE' and new.default_partner_id is not distinct from old.default_partner_id
   and new.charge_customer is not distinct from old.charge_customer
   and new.is_disposal is not distinct from old.is_disposal then return new; end if;
 if auth.uid() is not null and not private.can_manage_own_operation_config(new.organization_id,'service_types',
   case when tg_op='INSERT' then 'service_types.create' else 'service_types.edit' end) then
   raise exception 'Sem permissão para vincular parceiro.' using errcode='42501';
 end if;
 if not exists(select 1 from public.entities e join public.entity_roles r on r.entity_id=e.id
   where e.id=new.default_partner_id and e.organization_id=new.organization_id and e.is_active
   and r.role='partner' and r.is_active
   and (new.charge_customer or new.is_disposal or 'warranty'=any(e.partner_modalities))) then
   raise exception 'Selecione um parceiro ativo compatível com o tipo de atendimento.' using errcode='23503';
 end if;
 return new;
end $$;
revoke all on function private.validate_service_type_default_partner() from public,anon,authenticated;
create trigger service_types_validate_default_partner before insert or update of default_partner_id,charge_customer,is_disposal
 on public.service_types for each row execute function private.validate_service_type_default_partner();

do $patch$
declare d text; n text;
begin
 select pg_get_functiondef('public.load_service_types_configuration_v1(uuid)'::regprocedure) into d;
 n:=replace(d,$old$'charge_customer', item.charge_customer,$old$,$new$'charge_customer', item.charge_customer,
          'default_partner_id', item.default_partner_id,$new$);
 if n=d then raise exception 'Configuração de tipos mudou'; end if;
 execute n;
end $patch$;

create or replace function private.snapshot_warranty_default_partner()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_partner uuid;
begin
 if new.origin_type='service_order' and new.source_details->>'billing_model'='partner_warranty'
  and new.source_details->>'receivable_status'='pending_details' then
   select st.default_partner_id into v_partner
   from public.service_orders o join public.service_types st on st.id=o.service_type_id and st.organization_id=o.organization_id
   join public.entities e on e.id=st.default_partner_id and e.organization_id=st.organization_id and e.is_active
   join public.entity_roles r on r.entity_id=e.id and r.role='partner' and r.is_active
   where o.id::text=new.origin_reference and o.organization_id=new.organization_id and 'warranty'=any(e.partner_modalities)
   limit 1;
   new.source_details:=coalesce(new.source_details,'{}'::jsonb)||jsonb_build_object('default_partner_id',v_partner);
 end if;
 return new;
end $$;
revoke all on function private.snapshot_warranty_default_partner() from public,anon,authenticated;
create trigger snapshot_warranty_default_partner before insert on public.financial_entries
 for each row execute function private.snapshot_warranty_default_partner();

-- Resolve a suggestion for older pending warranty titles, never mutate their payer or balance.
create or replace function private.warranty_default_partner(p_organization_id uuid,p_entry_id uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare v_entry public.financial_entries%rowtype; v_partner uuid;
begin
 if auth.uid() is null or not private.can_access_finance(p_organization_id,'finance.settlements.create')
   or not private.can_view_financial_entry(p_organization_id,p_entry_id) then return null; end if;
 select * into v_entry from public.financial_entries where id=p_entry_id and organization_id=p_organization_id
   and origin_type='service_order' and source_details->>'billing_model'='partner_warranty' and source_details->>'receivable_status'='pending_details';
 if not found then return null; end if;
 if v_entry.source_details ? 'default_partner_id' then
   v_partner:=private.try_uuid(v_entry.source_details->>'default_partner_id');
 else
   select st.default_partner_id into v_partner from public.service_orders o join public.service_types st
     on st.id=o.service_type_id and st.organization_id=o.organization_id
     where o.id::text=v_entry.origin_reference and o.organization_id=p_organization_id;
 end if;
 if exists(select 1 from public.entities e join public.entity_roles r on r.entity_id=e.id
   where e.id=v_partner and e.organization_id=p_organization_id and e.is_active and r.role='partner' and r.is_active
   and 'warranty'=any(e.partner_modalities)) then return v_partner; end if;
 return null;
end $$;
revoke all on function private.warranty_default_partner(uuid,uuid) from public,anon;
grant execute on function private.warranty_default_partner(uuid,uuid) to authenticated;
create or replace function public.get_warranty_default_partner_v1(p_organization_id uuid,p_entry_id uuid)
returns uuid language sql stable security invoker set search_path='' as $$
 select private.warranty_default_partner(p_organization_id,p_entry_id)
$$;
revoke all on function public.get_warranty_default_partner_v1(uuid,uuid) from public,anon;
grant execute on function public.get_warranty_default_partner_v1(uuid,uuid) to authenticated;

-- Non-destructive orientation. The original bytes, signatures, attachments and links remain intact.
alter table public.media add column if not exists rotation_degrees smallint not null default 0 check(rotation_degrees in (0,90,180,270));
alter table public.financial_attachments add column if not exists rotation_degrees smallint not null default 0 check(rotation_degrees in (0,90,180,270));

create or replace function private.can_rotate_crm_media(p_organization_id uuid,p_media_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare m public.media%rowtype;
begin
 if auth.uid() is null then return false; end if;
 select * into m from public.media where id=p_media_id and organization_id=p_organization_id;
 if not found or m.bucket_id not in ('service-images','product-images','brand-images','public-assets','registration-files')
   or not (coalesce(m.mime_type,'') like 'image/%' or coalesce(m.file_name,'') ~* '\.(jpe?g|png|webp|gif)$') then return false; end if;
 return private.can_insert_media_record(p_organization_id,m.bucket_id,m.storage_path,auth.uid())
   or (m.bucket_id='service-images' and private.can_view_service_image_storage_object(m.storage_path,m.uploaded_by::text)
     and private.can_access_shared_organization_resource(p_organization_id,'orders','manage')
     and private.has_effective_organization_permission(p_organization_id,'orders.edit'))
   or exists(select 1 from public.financial_attachments a where a.source_media_id=m.id and a.organization_id=p_organization_id and a.archived_at is null
     and private.can_access_finance(p_organization_id,'finance.documents.manage')
     and private.can_view_financial_entry(p_organization_id,a.financial_entry_id));
end $$;
revoke all on function private.can_rotate_crm_media(uuid,uuid) from public,anon;
grant execute on function private.can_rotate_crm_media(uuid,uuid) to authenticated;

create or replace function public.get_crm_media_rotation_v1(p_organization_id uuid,p_media_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('degrees',m.rotation_degrees,'can_save',private.can_rotate_crm_media(p_organization_id,p_media_id))
 from public.media m where m.organization_id=p_organization_id and m.id=p_media_id
$$;
revoke all on function public.get_crm_media_rotation_v1(uuid,uuid) from public,anon;
grant execute on function public.get_crm_media_rotation_v1(uuid,uuid) to authenticated;

create or replace function private.save_crm_image_rotation(p_organization_id uuid,p_media_id uuid,p_attachment_id uuid,p_degrees integer)
returns integer language plpgsql security definer set search_path='' as $$
declare a public.financial_attachments%rowtype; v_media_id uuid;
begin
 if auth.uid() is null or p_organization_id is null or p_degrees is null or p_degrees not in (0,90,180,270)
    or (p_media_id is null)=(p_attachment_id is null) then raise exception 'Rotação inválida.' using errcode='22023'; end if;
 if p_attachment_id is not null then
   select * into a from public.financial_attachments where id=p_attachment_id and organization_id=p_organization_id and archived_at is null;
   if not found or not private.can_access_finance(p_organization_id,'finance.documents.manage')
      or not private.can_view_financial_entry(p_organization_id,a.financial_entry_id)
      or not (coalesce(a.mime_type,'') like 'image/%' or coalesce(a.file_name,'') ~* '\.(jpe?g|png|webp|gif)$') then
     raise exception 'Sem permissão para corrigir esta imagem.' using errcode='42501'; end if;
   v_media_id:=a.source_media_id;
 else
   if not private.can_rotate_crm_media(p_organization_id,p_media_id) then
     raise exception 'Sem permissão para corrigir esta imagem.' using errcode='42501'; end if;
   v_media_id:=p_media_id;
 end if;
 if v_media_id is not null then
   update public.media set rotation_degrees=p_degrees where id=v_media_id and organization_id=p_organization_id;
   if not found then raise exception 'Imagem não encontrada nesta empresa.' using errcode='42501'; end if;
   update public.financial_attachments set rotation_degrees=p_degrees
    where organization_id=p_organization_id and source_media_id=v_media_id and archived_at is null and rotation_degrees<>p_degrees;
 else
   update public.financial_attachments set rotation_degrees=p_degrees where id=a.id and organization_id=p_organization_id and archived_at is null;
 end if;
 return p_degrees;
end $$;
revoke all on function private.save_crm_image_rotation(uuid,uuid,uuid,integer) from public,anon;
grant execute on function private.save_crm_image_rotation(uuid,uuid,uuid,integer) to authenticated;
create or replace function public.save_crm_image_rotation_v1(p_organization_id uuid,p_media_id uuid,p_attachment_id uuid,p_degrees integer)
returns integer language sql security invoker set search_path='' as $$
 select private.save_crm_image_rotation(p_organization_id,p_media_id,p_attachment_id,p_degrees)
$$;
revoke all on function public.save_crm_image_rotation_v1(uuid,uuid,uuid,integer) from public,anon;
grant execute on function public.save_crm_image_rotation_v1(uuid,uuid,uuid,integer) to authenticated;

create or replace function private.copy_financial_attachment_rotation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.source_media_id is not null then
   select rotation_degrees into new.rotation_degrees from public.media
     where id=new.source_media_id and organization_id=new.organization_id;
   new.rotation_degrees:=coalesce(new.rotation_degrees,0);
 end if;
 return new;
end $$;
revoke all on function private.copy_financial_attachment_rotation() from public,anon,authenticated;
create trigger copy_financial_attachment_rotation before insert on public.financial_attachments
 for each row execute function private.copy_financial_attachment_rotation();
notify pgrst,'reload schema';
commit;
