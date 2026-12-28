-- Identidade de origem para evidências logísticas (sem exclusão ou alteração de dados).
-- Mantém as regras existentes de escopo e acesso, inclusive para o aplicativo 1.9.2.
begin;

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
    with visible as materialized (
      select * from private.driver_job_media_rows(p_org, p_job)
    )
    select jsonb_agg(to_jsonb(x) order by x.kind, x.position_in_kind, x.created_at, x.path)
    from (
      select distinct on (r.bucket, r.path) r.*
      from visible r
      -- A cópia antiga é equivalente somente quando seu vínculo persistido aponta
      -- para um original que o motorista já pode ver nesta mesma OS.
      where not exists (
        select 1
        from public.logistics_jobs j
        join public.logistics_evidence_order_links l
          on l.organization_id = j.organization_id and l.order_id = j.order_id
        join public.media m on m.id = l.media_id and m.organization_id = l.organization_id
        join visible original on original.bucket = 'logistics-evidence' and original.path = l.source_path
        where j.organization_id = p_org and j.id = p_job
          and m.bucket_id = r.bucket and m.storage_path = r.path
          and (r.bucket, r.path) <> (original.bucket, original.path)
      )
      order by r.bucket, r.path, r.kind
    ) x
  ), '[]'::jsonb);
end $$;
revoke all on function public.driver_job_media_v1(uuid, uuid) from public, anon;
grant execute on function public.driver_job_media_v1(uuid, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.driver_evidence_sources_v1(p_org uuid, p_job uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
declare uid uuid:=(select auth.uid()); j public.logistics_jobs%rowtype; files jsonb;
begin
 if uid is null then raise exception 'Sessão indisponível.' using errcode='42501'; end if;
 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job;
 if not found or j.shift_id is null or not private.owns_logistics_shift(p_org,j.shift_id) or j.order_id is null
    or j.status not in ('collected','received','delivered') then
  raise exception 'Evidências indisponíveis para esta operação.' using errcode='42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('path',o.name,'created_at',o.created_at) order by o.created_at,o.name),'[]'::jsonb) into files
 from storage.objects o
 where o.bucket_id='logistics-evidence'
   and o.name like p_org::text||'/'||p_job::text||'/'||uid::text||'/photo-%'
   and o.created_at>=coalesce(j.arrived_at,j.created_at)
   and not exists(select 1 from public.logistics_evidence_order_links l where l.organization_id=p_org and l.source_path=o.name)
   -- O gatilho de confirmação atual já vincula o original diretamente à OS.
   -- Clientes antigos ainda chamam a Edge Function: não copiar a mesma origem.
   and not exists (
     select 1 from public.media m
     join public.service_order_situation_media a
       on a.media_id=m.id and a.organization_id=m.organization_id
     where m.organization_id=p_org and m.bucket_id='logistics-evidence'
       and m.storage_path=o.name and a.service_order_id=j.order_id
       and a.situation_id is null
   );
 return jsonb_build_object('order_id',j.order_id,'kind',j.kind,'status',j.status,'files',files);
end $$;
revoke all on function public.driver_evidence_sources_v1(uuid,uuid) from public,anon;
grant execute on function public.driver_evidence_sources_v1(uuid,uuid) to authenticated;

commit;
