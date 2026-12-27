begin;
alter table public.device_capture_events add column quote_received_at timestamptz, add column quote_remove_requested boolean not null default false, add column quote_remove_error text;
alter table public.service_order_quote_photos add column capture_event_id bigint references public.device_capture_events(id) on delete set null;
create unique index service_order_quote_photos_capture_event_uidx on public.service_order_quote_photos(capture_event_id) where capture_event_id is not null;
create or replace function private.guard_quote_capture_photo_link() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.capture_event_id is null then return new; end if;
 if not exists(select 1 from public.device_capture_events e join public.device_capture_sessions s on s.id=e.session_id
   where e.id=new.capture_event_id and e.event_type='photo' and e.quote_item_id=new.quote_item_id
     and e.quote_received_at is null and s.capture_context='quote' and s.organization_id=new.organization_id
     and s.service_order_id=new.service_order_id and s.created_by=auth.uid()
     and s.status='active' and s.expires_at>now()) then
   raise exception 'Captura de foto inválida ou expirada.' using errcode='42501';
 end if;
 return new;
end;
$$;
revoke all on function private.guard_quote_capture_photo_link() from public,anon,authenticated;
create trigger guard_quote_capture_photo_link before insert on public.service_order_quote_photos for each row execute function private.guard_quote_capture_photo_link();
create or replace function private.mark_quote_capture_photo_received() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.capture_event_id is not null then update public.device_capture_events set quote_received_at=now() where id=new.capture_event_id; end if;
 return new;
end;
$$;
revoke all on function private.mark_quote_capture_photo_received() from public,anon,authenticated;
create trigger mark_quote_capture_photo_received after insert on public.service_order_quote_photos for each row execute function private.mark_quote_capture_photo_received();
commit;
