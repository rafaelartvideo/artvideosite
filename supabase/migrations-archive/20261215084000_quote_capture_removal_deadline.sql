begin;
alter table public.device_capture_events add column if not exists quote_remove_requested_at timestamptz;
update public.device_capture_events set quote_remove_requested=false,quote_remove_error='O computador não confirmou a remoção. Tente novamente.' where quote_remove_requested=true and quote_remove_requested_at is null;
commit;
