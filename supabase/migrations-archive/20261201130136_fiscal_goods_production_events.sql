create table if not exists public.fiscal_goods_production_events (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null, binding_id uuid not null,
 operation_id uuid not null references public.fiscal_goods_production_operations(id) on delete restrict,
 environment integer not null default 1 check(environment=1), kind text not null check(kind in ('cancel','correct')),
 event_text text not null check(length(event_text) between 15 and 1000 and (kind<>'cancel' or length(event_text)<=255)),
 idempotency_key uuid not null default gen_random_uuid() unique,
 state text not null default 'prepared' check(state in ('prepared','sending','queued','uncertain','processing','awaiting_confirmation','authorized','rejected','discarded')),
 remote_sequence integer check(remote_sequence>0), official_code text, protocol text,
 created_by uuid not null, updated_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(state<>'authorized' or (protocol is not null and official_code is not null and remote_sequence is not null))
);
alter table public.fiscal_goods_production_events enable row level security;
revoke all on public.fiscal_goods_production_events from public,anon,authenticated;
grant select,insert,update on public.fiscal_goods_production_events to service_role;
create unique index if not exists fiscal_goods_production_events_open on public.fiscal_goods_production_events(operation_id) where state not in ('authorized','rejected','discarded');
create unique index if not exists fiscal_goods_production_events_sequence on public.fiscal_goods_production_events(operation_id,kind,remote_sequence) where remote_sequence is not null;