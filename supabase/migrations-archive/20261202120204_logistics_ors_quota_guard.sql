set local lock_timeout='3s';
create table private.logistics_ors_quota (
 endpoint text not null, bucket_kind text not null check(bucket_kind in ('day','minute')), bucket timestamptz not null, calls integer not null default 0,
 primary key(endpoint,bucket_kind,bucket)
);
alter table private.logistics_ors_quota enable row level security;
revoke all on private.logistics_ors_quota from public,anon,authenticated;
-- Global quota per API key/project; atomic across function instances and companies.
create function public.reserve_logistics_ors_quota(p_endpoint text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare daily integer; minute_limit integer; day_start timestamptz; minute_start timestamptz; used_day integer; used_minute integer;
begin
 case p_endpoint
 when 'directions' then daily:=1600; minute_limit:=32;
 when 'geocode' then daily:=2400; minute_limit:=80;
 when 'optimization' then daily:=400; minute_limit:=32;
 when 'matrix' then daily:=400; minute_limit:=32;
 when 'snap' then daily:=1600; minute_limit:=80;
 else return false;end case;
 day_start:=date_trunc('day',now(),'UTC');minute_start:=date_trunc('minute',now());
 perform pg_advisory_xact_lock(hashtextextended('logistics-ors:'||p_endpoint,0));
 select calls into used_day from private.logistics_ors_quota where endpoint=p_endpoint and bucket_kind='day' and bucket=day_start;
 select calls into used_minute from private.logistics_ors_quota where endpoint=p_endpoint and bucket_kind='minute' and bucket=minute_start;
 if coalesce(used_day,0)>=daily or coalesce(used_minute,0)>=minute_limit then return false;end if;
 insert into private.logistics_ors_quota(endpoint,bucket_kind,bucket,calls) values(p_endpoint,'day',day_start,1),(p_endpoint,'minute',minute_start,1)
 on conflict(endpoint,bucket_kind,bucket) do update set calls=private.logistics_ors_quota.calls+1;
 delete from private.logistics_ors_quota where endpoint=p_endpoint and bucket < now()-interval '2 days';
 return true;
end $$;
grant usage on schema private to service_role;
grant select,insert,update,delete on private.logistics_ors_quota to service_role;
revoke all on function public.reserve_logistics_ors_quota(text) from public,anon,authenticated;
grant execute on function public.reserve_logistics_ors_quota(text) to service_role;
