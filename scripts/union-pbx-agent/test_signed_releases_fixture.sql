-- Complementa a fixture do catálogo com as colunas reais de pbx_vps_hosts usadas pela atualização.
alter table public.pbx_vps_hosts add column enabled boolean not null default true, add column last_seen_at timestamptz;
