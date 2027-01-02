-- Reserva mínima de disco da VPS antes de iniciar uma gravação e resultado da conferência periódica dos
-- arquivos gerenciados. Não destrutiva: três colunas e duas funções.
-- Padrão de 5 GiB num disco de 100 GB: cobre sistema, logs do Asterisk, backups e atualizações, que exigem
-- 500 MB livres; uma ligação gravada consome cerca de 58 MB por hora (PCM 8 kHz, mono, 16 bits).
-- Abaixo da reserva só a gravação nova deixa de começar; ligações e gravações existentes não são afetadas.
-- Reversão: revogar as funções; a coluna pode permanecer.

alter table public.pbx_vps_hosts add column recording_min_free_bytes bigint not null default 5368709120
  constraint pbx_vps_hosts_recording_reserve check (recording_min_free_bytes between 1073741824 and 53687091200);

-- Situação enviada pela própria VPS (só classes e nomes de arquivo, nunca conteúdo).
alter table public.pbx_vps_hosts add column reconcile jsonb
  constraint pbx_vps_hosts_reconcile check (reconcile is null or (jsonb_typeof(reconcile) = 'object' and pg_column_size(reconcile) <= 32768));
alter table public.pbx_vps_hosts add column reconcile_at timestamptz;

create function public.pbx_vps_storage_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'recording_min_free_bytes', recording_min_free_bytes,
      'reconcile', reconcile, 'reconcile_at', reconcile_at))
    from public.pbx_vps_hosts where revoked_at is null), '[]'::jsonb);
end $$;

create function public.pbx_set_vps_storage_reserve(p_vps uuid, p_bytes bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  if p_bytes is null or p_bytes not between 1073741824 and 53687091200 then
    raise exception 'A reserva deve ficar entre 1 GB e 50 GB.' using errcode = '23514'; end if;
  update public.pbx_vps_hosts set recording_min_free_bytes = p_bytes where id = p_vps and revoked_at is null;
  if not found then raise exception 'VPS inexistente.' using errcode = '23514'; end if;
  perform private.pbx_audit('user', (select auth.uid()), p_vps, null, null, 'storage.reserve', jsonb_build_object('bytes', p_bytes));
end $$;

revoke all on function public.pbx_vps_storage_settings(), public.pbx_set_vps_storage_reserve(uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.pbx_vps_storage_settings(), public.pbx_set_vps_storage_reserve(uuid, bigint) to authenticated;
