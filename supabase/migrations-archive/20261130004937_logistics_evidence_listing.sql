create function public.list_logistics_evidence(p_org uuid,p_job uuid)
returns table(path text,created_at timestamptz,actor_id text,kind text)
language sql stable security invoker set search_path='' as $$
 select o.name,o.created_at,split_part(o.name,'/',3),
 case when split_part(o.name,'/',4) like 'signature-%' then 'signature' else 'photo' end
 from storage.objects o
 where o.bucket_id='logistics-evidence' and o.name like p_org::text||'/'||p_job::text||'/%'
 and private.logistics_evidence_access(o.name,false)
 order by o.created_at desc,o.name limit 51
$$;
revoke all on function public.list_logistics_evidence(uuid,uuid) from public,anon,authenticated;
grant execute on function public.list_logistics_evidence(uuid,uuid) to authenticated;
