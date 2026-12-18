begin;
alter table public.device_capture_sessions drop constraint device_capture_sessions_mobile_flow_check;
alter table public.device_capture_sessions add constraint device_capture_sessions_mobile_flow_check check (mobile_flow in ('','payment_proof','terminal_return','terminal_disposal'));
commit;