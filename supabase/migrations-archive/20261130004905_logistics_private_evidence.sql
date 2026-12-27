set local lock_timeout='3s';
set local statement_timeout='60s';
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('logistics-evidence','logistics-evidence',false,5242880,array['image/jpeg','image/png','image/webp']);
-- Object path: organization/job/actor/kind-random-id.ext. RLS of the referenced job enforces tenant and assignment.
create function private.logistics_evidence_access(p_name text,p_write boolean) returns boolean
language sql stable security invoker set search_path='' as $$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(photo-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (split_part(p_name,'/',3)=(select auth.uid())::text and j.status='arrived')))
$$;
revoke all on function private.logistics_evidence_access(text,boolean) from public,anon,authenticated;
grant execute on function private.logistics_evidence_access(text,boolean) to authenticated;
create policy logistics_evidence_read on storage.objects for select to authenticated using (
 bucket_id='logistics-evidence' and private.logistics_evidence_access(name,false)
);
create policy logistics_evidence_insert on storage.objects for insert to authenticated with check (
 bucket_id='logistics-evidence' and private.logistics_evidence_access(name,true)
);
-- Restrictive protections prevent future broad policies from making evidence public or mutable.
create policy logistics_evidence_read_guard on storage.objects as restrictive for select to authenticated using (
 bucket_id<>'logistics-evidence' or private.logistics_evidence_access(name,false)
);
create policy logistics_evidence_insert_guard on storage.objects as restrictive for insert to authenticated with check (
 bucket_id<>'logistics-evidence' or private.logistics_evidence_access(name,true)
);
create policy logistics_evidence_no_anon on storage.objects as restrictive for all to anon using (bucket_id<>'logistics-evidence') with check (bucket_id<>'logistics-evidence');
create policy logistics_evidence_no_overwrite on storage.objects as restrictive for update to authenticated using (bucket_id<>'logistics-evidence') with check (bucket_id<>'logistics-evidence');
create policy logistics_evidence_no_delete on storage.objects as restrictive for delete to authenticated using (bucket_id<>'logistics-evidence');
