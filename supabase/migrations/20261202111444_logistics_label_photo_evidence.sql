set local lock_timeout='3s';
-- A label is a distinct attachment; never infer it from a generic photo.
create or replace function private.logistics_evidence_access(p_name text,p_write boolean)
returns boolean language sql stable set search_path='' as $$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/((photo|label)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (split_part(p_name,'/',3)=(select auth.uid())::text and
 (j.status='arrived' or (split_part(p_name,'/',4) like 'label-%' and j.status in ('requested','assigned','loaded') and private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage'))))))
$$;
create or replace function public.list_logistics_evidence(p_org uuid,p_job uuid)
returns table(path text,created_at timestamptz,actor_id text,kind text) language sql stable set search_path='' as $$
 select o.name,o.created_at,split_part(o.name,'/',3),
 case when split_part(o.name,'/',4) like 'signature-%' then 'signature' when split_part(o.name,'/',4) like 'label-%' then 'label' else 'photo' end
 from storage.objects o where o.bucket_id='logistics-evidence' and o.name like p_org::text||'/'||p_job::text||'/%'
 and private.logistics_evidence_access(o.name,false) order by o.created_at desc,o.name limit 51
$$;
create function public.list_logistics_label_photos(p_org uuid,p_jobs uuid[])
returns table(job_id uuid,path text) language sql stable security invoker set search_path='' as $$
 select j.id,o.name from public.logistics_jobs j
 join lateral (select x.name from storage.objects x where x.bucket_id='logistics-evidence' and x.name like p_org::text||'/'||j.id::text||'/%/label-%'
 and private.logistics_evidence_access(x.name,false) order by x.created_at desc,x.name limit 1) o on true
 where j.organization_id=p_org and j.id=any(p_jobs) and coalesce(cardinality(p_jobs),0)<=201
$$;
revoke all on function public.list_logistics_label_photos(uuid,uuid[]) from public,anon;
grant execute on function public.list_logistics_label_photos(uuid,uuid[]) to authenticated;
