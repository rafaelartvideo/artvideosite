begin;
alter table public.device_capture_sessions drop constraint device_capture_sessions_capture_context_check;
alter table public.device_capture_sessions add constraint device_capture_sessions_capture_context_check
  check (capture_context in ('order','product','registration','quote','invoice','customer_request','whatsapp'));
commit;
