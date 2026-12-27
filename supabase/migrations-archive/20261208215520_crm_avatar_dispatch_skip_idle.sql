do $guard$
begin
  if md5(pg_get_functiondef('private.dispatch_crm_avatar_sync()'::regprocedure))
     <> '5883209e053c0e16e58ab214808a5864' then
    raise exception 'Unexpected CRM avatar dispatcher definition';
  end if;
end;
$guard$;

create or replace function private.dispatch_crm_avatar_sync()
returns void language plpgsql security definer set search_path='' as $function$
declare
  worker_token text;
  seeded_at timestamptz;
begin
  select token, last_seed_at into worker_token, seeded_at
  from private.crm_avatar_sync_control where singleton and enabled;
  if worker_token is null then return; end if;

  -- A broad queue check is intentional: the claim still owns tenant,
  -- connected-channel and freshness validation. Seed discovery still runs on time.
  if seeded_at >= now() - interval '10 minutes'
     and not exists (
       select 1 from private.crm_avatar_sync_queue q
       where q.next_at <= now() and (q.lease_until is null or q.lease_until <= now())
     ) then return;
  end if;

  perform net.http_post(
    url := 'https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/union-whatsapp-avatar-worker',
    headers := jsonb_build_object('Content-Type','application/json','x-avatar-worker-key',worker_token),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$function$;
