-- Recepção das filas como em produção (só as colunas usadas pelos avisos padrão).
create table public.pbx_queue_reception (queue_id uuid not null, organization_id uuid not null, enabled boolean not null, voice text not null default 'feminino');
-- Falha provocada pelo teste em uma fila específica.
create table public.fixture_blocked_queue (id uuid primary key);
create function private.fixture_block_queue() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.fixture_blocked_queue b where b.id = new.id) then
    raise exception 'fila indisponivel' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger fixture_block_queue before update on public.pbx_queues for each row execute function private.fixture_block_queue();
