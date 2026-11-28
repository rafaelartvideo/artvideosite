-- Staging only, after routes-schema-staging.sql.
-- Only the authenticated edge function's service role can reserve usage.
begin;
create table public.logistics_google_usage (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  usage_day date not null,
  requests integer not null default 0 check(requests between 0 and 20),
  primary key(organization_id,usage_day)
);
alter table public.logistics_google_usage enable row level security;
revoke all on public.logistics_google_usage from public,anon,authenticated;
create function public.reserve_logistics_google_request(p_organization_id uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
declare reserved integer;
begin
  insert into public.logistics_google_usage as u(organization_id,usage_day,requests)
  values(p_organization_id,(now() at time zone 'UTC')::date,1)
  on conflict (organization_id,usage_day) do update set requests=u.requests+1 where u.requests<20
  returning requests into reserved;
  return reserved is not null;
end $$;
revoke all on function public.reserve_logistics_google_request(uuid) from public,anon,authenticated;
grant execute on function public.reserve_logistics_google_request(uuid) to service_role;
grant select,insert,update on public.logistics_google_usage to service_role;
commit;
