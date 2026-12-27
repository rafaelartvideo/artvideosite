begin;
insert into public.permissions(key,label,description,module_name,sort_order)
values('fiscal.homologation.events','Cancelar e corrigir notas de teste','Preparar e transmitir eventos de NF-e exclusivamente em homologação','Fiscal',5306)
on conflict(key) do nothing;
create table public.fiscal_homologation_events (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 binding_id uuid not null references public.fiscal_organization_bindings(id) on delete cascade,
 operation_id uuid not null references public.fiscal_homologation_operations(id) on delete restrict,
 environment integer not null default 2 check(environment=2),
 kind text not null check(kind in ('cancel','correct')),
 event_text text not null check(length(event_text)>=15 and length(event_text)<=case when kind='cancel' then 255 else 1000 end),
 idempotency_key uuid not null unique default gen_random_uuid(),
 state text not null default 'prepared' check(state in ('prepared','sending','queued','uncertain','processing','awaiting_confirmation','authorized','rejected')),
 remote_sequence integer check(remote_sequence>0),
 official_code text,
 protocol text,
 created_by uuid not null,
 updated_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check(state<>'authorized' or (remote_sequence is not null and official_code is not null and protocol is not null))
);
create unique index fiscal_homologation_events_open_uidx on public.fiscal_homologation_events(operation_id) where state not in ('authorized','rejected');
create unique index fiscal_homologation_events_sequence_uidx on public.fiscal_homologation_events(operation_id,kind,remote_sequence) where remote_sequence is not null;
create index fiscal_homologation_events_scope_idx on public.fiscal_homologation_events(organization_id,binding_id,operation_id,created_at desc);
alter table public.fiscal_homologation_events enable row level security;
revoke all on public.fiscal_homologation_events from public,anon,authenticated;
grant select,insert,update on public.fiscal_homologation_events to service_role;
commit;
