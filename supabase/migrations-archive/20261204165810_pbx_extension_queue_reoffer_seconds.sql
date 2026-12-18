alter table public.pbx_extensions add column if not exists queue_reoffer_seconds integer not null default 10 check (queue_reoffer_seconds = 0 or queue_reoffer_seconds between 5 and 120);
grant select (queue_reoffer_seconds), update (queue_reoffer_seconds) on public.pbx_extensions to authenticated;
comment on column public.pbx_extensions.queue_reoffer_seconds is 'Seconds to defer an incoming queue offer in the CRM softphone; 0 disables deferral.';
