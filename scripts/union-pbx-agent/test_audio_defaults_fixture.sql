-- Recepção das filas como em produção (só as colunas usadas pelos avisos padrão).
create table public.pbx_queue_reception (queue_id uuid not null, organization_id uuid not null, enabled boolean not null);
