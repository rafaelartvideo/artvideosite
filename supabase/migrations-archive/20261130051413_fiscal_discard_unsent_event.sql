begin;
alter table public.fiscal_homologation_events drop constraint fiscal_homologation_events_state_check,
 add constraint fiscal_homologation_events_state_check check(state in ('prepared','sending','queued','uncertain','processing','awaiting_confirmation','authorized','rejected','discarded'));
drop index public.fiscal_homologation_events_open_uidx;
create unique index fiscal_homologation_events_open_uidx on public.fiscal_homologation_events(operation_id) where state not in ('authorized','rejected','discarded');
commit;
