-- Evidência de entrega/coleta em vídeo (motorista, até 30 s no aplicativo; até 50 MB no bucket).
-- A função abaixo parte da definição vigente (20261223140000); só a regex do nome muda.
-- Os vídeos reaproveitam o prefixo "photo-" para continuar valendo nas regras existentes
-- (driver_advance_job_v1/has_photo, driver_evidence_sources_v1, list_logistics_evidence);
-- o tipo é identificado pela extensão. Nenhuma política de acesso é afrouxada:
-- continua valendo empresa/operação/motorista no caminho e a etapa "arrived" para escrita.
-- Rollback: restaurar a regex anterior (jpg|png|webp) e
--   update storage.buckets set file_size_limit=5242880, allowed_mime_types='{image/jpeg,image/png,image/webp}' where id='logistics-evidence';

update storage.buckets
   set file_size_limit = 52428800,
       allowed_mime_types = '{image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm}'::text[]
 where id = 'logistics-evidence';

CREATE OR REPLACE FUNCTION private.logistics_evidence_access(p_name text, p_write boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(photo-[0-9a-f-]{36}[.](jpg|png|webp|mp4|mov|webm)|label-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and ((not p_write and private.can_read_linked_logistics_evidence(p_name)) or exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (
  split_part(p_name,'/',3)=(select auth.uid())::text
  and ((private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')) or private.owns_logistics_shift(j.organization_id,j.shift_id))
  and (((j.status='arrived' or ((j.kind='pickup' and j.status='assigned') or (j.kind='delivery' and j.status='loaded')) and exists(select 1 from public.logistics_displacements d where d.organization_id=j.organization_id and d.job_id=j.id and d.shift_id=j.shift_id)) and private.owns_logistics_shift(j.organization_id,j.shift_id)) or (split_part(p_name,'/',4) like 'label-%' and j.status in ('requested','assigned','loaded') and private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')))
 ))))
$function$;
