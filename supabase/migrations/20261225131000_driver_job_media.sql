-- Mídias das paradas no aplicativo do motorista: fotos e vídeos do equipamento e do sintoma,
-- etiqueta, evidências de coleta/entrega e comprovantes. Só leitura, restrita às paradas da
-- jornada aberta do próprio motorista. Nada é apagado, movido ou copiado.
begin;

-- A leitura de um arquivo parte da mídia para as paradas que a citam.
create index if not exists service_order_situation_media_media on public.service_order_situation_media(media_id);

-- O que o motorista pode ver de uma parada. É a única fonte da regra: a RPC lista a partir
-- daqui e a política do Storage consulta a mesma origem.
create or replace function private.driver_job_media_rows(p_org uuid, p_job uuid)
returns table(bucket text, path text, kind text, mime_type text, rotation integer, created_at timestamptz, position_in_kind integer)
language sql stable security definer set search_path to ''
as $$
  with job as (
    select j.id, j.order_id, j.kind
    from public.logistics_jobs j
    where j.organization_id = p_org and j.id = p_job and j.status <> 'cancelled'
      and private.owns_logistics_shift(j.organization_id, j.shift_id)
  )
  -- Cadastro da OS: equipamento e registros do sintoma (até 499) e etiqueta (500 a 999).
  select m.bucket_id, m.storage_path,
    case when l.sort_order >= 500 then 'label' else 'equipment' end,
    m.mime_type, coalesce(m.rotation_degrees, 0)::integer, l.created_at, l.sort_order
  from job
  join public.service_order_media l on l.organization_id = p_org and l.service_order_id = job.order_id and l.sort_order < 1000
  join public.media m on m.id = l.media_id and m.organization_id = p_org
  where m.bucket_id = 'service-images' and nullif(m.storage_path, '') is not null
  union all
  -- Evidências já anexadas à OS. Comprovante de pagamento: só o enviado pelo próprio motorista.
  select m.bucket_id, m.storage_path, types.kind,
    m.mime_type, coalesce(m.rotation_degrees, 0)::integer, a.created_at, 0
  from job
  join public.service_order_situation_media a on a.organization_id = p_org and a.service_order_id = job.order_id and a.situation_id is null
  join public.attachment_types t on t.id = a.attachment_type_id and t.organization_id = p_org
  join (values
    ('evidência de coleta', 'pickup_evidence'), ('evidencia de coleta', 'pickup_evidence'),
    ('evidência de entrega', 'delivery_evidence'), ('evidencia de entrega', 'delivery_evidence'),
    ('evidência de devolução', 'return_evidence'),
    ('evidência de recebimento na assistência', 'receipt'),
    ('comprovante de pagamento', 'payment_proof')
  ) as types(name, kind) on types.name = lower(btrim(t.name))
  join public.media m on m.id = a.media_id and m.organization_id = p_org
  where m.bucket_id in ('service-images', 'logistics-evidence') and nullif(m.storage_path, '') is not null
    and (types.kind <> 'payment_proof' or a.uploaded_by = (select auth.uid()))
  union all
  -- Envios do próprio motorista nesta parada que ainda não viraram anexo da OS.
  select o.bucket_id, o.name,
    case
      when split_part(o.name, '/', 4) like 'payment-%' then 'payment_proof'
      when split_part(o.name, '/', 4) like 'label-%' then 'label'
      when job.kind = 'pickup' then 'pickup_evidence'
      else 'delivery_evidence'
    end,
    o.metadata->>'mimetype', 0, o.created_at, 0
  from job
  join storage.objects o on o.bucket_id = 'logistics-evidence'
    and o.name like p_org::text || '/' || job.id::text || '/' || (select auth.uid())::text || '/%'
  where split_part(o.name, '/', 4) ~ '^(photo|payment|label)-'
    and not exists (select 1 from public.media m where m.bucket_id = 'logistics-evidence' and m.storage_path = o.name)
    and not exists (select 1 from public.logistics_evidence_order_links k where k.organization_id = p_org and k.source_path = o.name)
$$;
revoke all on function private.driver_job_media_rows(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.driver_job_media_v1(p_org uuid, p_job uuid)
returns jsonb language plpgsql stable security definer set search_path to ''
as $$
begin
  if (select auth.uid()) is null or not exists (
    select 1 from public.logistics_jobs j
    where j.organization_id = p_org and j.id = p_job and j.status <> 'cancelled'
      and private.owns_logistics_shift(j.organization_id, j.shift_id)
  ) then
    raise exception 'Fotos indisponíveis para esta parada.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.kind, x.position_in_kind, x.created_at, x.path)
    from (
      select distinct on (r.bucket, r.path) r.*
      from private.driver_job_media_rows(p_org, p_job) r
      order by r.bucket, r.path, r.kind
    ) x
  ), '[]'::jsonb);
end $$;
revoke all on function public.driver_job_media_v1(uuid, uuid) from public, anon;
grant execute on function public.driver_job_media_v1(uuid, uuid) to authenticated;

-- Leitura do arquivo (URL assinada): os mesmos itens que a RPC lista. Parte do arquivo pedido
-- para as paradas que o citam, em vez de montar a lista de todas as paradas a cada objeto.
create or replace function private.can_read_driver_job_media(p_bucket text, p_path text)
returns boolean language sql stable security definer set search_path to ''
as $$
  select (select auth.uid()) is not null and (
  -- Envio do próprio motorista numa parada da jornada aberta (ainda sem anexo na OS).
  (p_bucket = 'logistics-evidence' and split_part(p_path, '/', 3) = (select auth.uid())::text
    and exists (
      select 1 from public.logistics_jobs j
      where j.organization_id::text = split_part(p_path, '/', 1) and j.id::text = split_part(p_path, '/', 2)
        and j.status <> 'cancelled' and private.owns_logistics_shift(j.organization_id, j.shift_id)
    ))
  or exists (
    select 1
    from (
      select j.organization_id, j.id
      from public.media m
      join public.service_order_media l on l.media_id = m.id and l.organization_id = m.organization_id
      join public.logistics_jobs j on j.order_id = l.service_order_id and j.organization_id = m.organization_id
      where m.bucket_id = p_bucket and m.storage_path = p_path
      union
      select j.organization_id, j.id
      from public.media m
      join public.service_order_situation_media a on a.media_id = m.id and a.organization_id = m.organization_id
      join public.logistics_jobs j on j.order_id = a.service_order_id and j.organization_id = m.organization_id
      where m.bucket_id = p_bucket and m.storage_path = p_path
    ) candidate
    cross join lateral private.driver_job_media_rows(candidate.organization_id, candidate.id) r
    where r.bucket = p_bucket and r.path = p_path
  ))
$$;
revoke all on function private.can_read_driver_job_media(text, text) from public, anon, service_role;
grant execute on function private.can_read_driver_job_media(text, text) to authenticated;

drop policy if exists driver_job_media_storage_select on storage.objects;
create policy driver_job_media_storage_select on storage.objects for select to authenticated
using (
  bucket_id in ('service-images', 'logistics-evidence') and private.can_read_driver_job_media(bucket_id, name)
);

commit;
