-- Notificações push do aplicativo Union World (Firebase Cloud Messaging como transporte).
--
-- Núcleo do aplicativo, não do módulo Motorista: qualquer módulo chama private.app_notify(...).
-- O Firebase só transporta; quem decide quem recebe o quê é este banco. Tabelas fechadas (RLS sem
-- política): o acesso é só pelas funções abaixo. Aditiva: não altera nem apaga dado existente.

create table if not exists public.app_push_installations (
  installation_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null check (char_length(token) between 20 and 4096),
  platform text not null default 'android' check (platform in ('android')),
  app_version text,
  enabled boolean not null default true,
  disabled_reason text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create unique index if not exists app_push_installations_token_uq on public.app_push_installations(token);
create index if not exists app_push_installations_user_idx on public.app_push_installations(user_id) where enabled;

create table if not exists public.app_push_preferences (
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('assignments','changes','cancellations','notices')),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);

create table if not exists public.app_notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  module text not null check (module ~ '^[a-z_]{2,40}$'),
  category text not null check (category in ('assignments','changes','cancellations','notices')),
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 400),
  data jsonb not null default '{}'::jsonb,
  dedupe_key text not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','skipped')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  claimed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text
);
-- Um só aviso pendente por assunto e destinatário: rajadas viram uma notificação.
create unique index if not exists app_notifications_pending_uq on public.app_notifications(user_id, dedupe_key) where status='pending';
create index if not exists app_notifications_due_idx on public.app_notifications(available_at) where status in ('pending','sending');
create index if not exists app_notifications_org_idx on public.app_notifications(organization_id, created_at desc);
create index if not exists app_notifications_user_idx on public.app_notifications(user_id);
create index if not exists app_notifications_actor_idx on public.app_notifications(created_by, created_at) where category='notices';

create table if not exists public.app_notification_deliveries (
  id bigint generated always as identity primary key,
  notification_id uuid not null references public.app_notifications(id) on delete cascade,
  installation_id uuid not null,
  status text not null check (status in ('sent','invalid_token','retry','error')),
  error_code text,
  message_id text,
  created_at timestamptz not null default now()
);
create index if not exists app_notification_deliveries_notification_idx on public.app_notification_deliveries(notification_id);

alter table public.app_push_installations enable row level security;
alter table public.app_push_preferences enable row level security;
alter table public.app_notifications enable row level security;
alter table public.app_notification_deliveries enable row level security;
revoke all on table public.app_push_installations from public,anon,authenticated;
revoke all on table public.app_push_preferences from public,anon,authenticated;
revoke all on table public.app_notifications from public,anon,authenticated;
revoke all on table public.app_notification_deliveries from public,anon,authenticated;

-- ── Registro do aparelho e preferências ────────────────────────────────────────────────────
create or replace function public.app_push_register_v1(p_installation uuid, p_token text, p_platform text default 'android', p_app_version text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Sem permissão.' using errcode='42501'; end if;
  if p_installation is null or char_length(coalesce(p_token,'')) not between 20 and 4096 then
    raise exception 'Registro de notificação inválido.';
  end if;
  -- O mesmo token nunca pertence a duas instalações (reinstalação ou restauração do aparelho).
  delete from public.app_push_installations where token=p_token and installation_id<>p_installation;
  insert into public.app_push_installations(installation_id,user_id,token,platform,app_version)
  values (p_installation,uid,p_token,coalesce(p_platform,'android'),left(p_app_version,40))
  on conflict (installation_id) do update set user_id=excluded.user_id, token=excluded.token,
    platform=excluded.platform, app_version=excluded.app_version, enabled=true, disabled_reason=null, last_seen_at=now();
  -- Limite por pessoa: os aparelhos mais antigos deixam de receber.
  update public.app_push_installations set enabled=false, disabled_reason='limite_de_aparelhos'
   where installation_id in (select i.installation_id from public.app_push_installations i
     where i.user_id=uid and i.enabled order by i.last_seen_at desc offset 10);
end $$;

create or replace function public.app_push_unregister_v1(p_installation uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sem permissão.' using errcode='42501'; end if;
  update public.app_push_installations set enabled=false, disabled_reason='saida_da_conta'
   where installation_id=p_installation and user_id=(select auth.uid());
end $$;

create or replace function public.app_push_preferences_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Sem permissão.' using errcode='42501'; end if;
  return (select jsonb_object_agg(c.category, coalesce(p.enabled,true))
    from unnest(array['assignments','changes','cancellations','notices']) as c(category)
    left join public.app_push_preferences p on p.user_id=uid and p.category=c.category);
end $$;

create or replace function public.app_push_set_preference_v1(p_category text, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Sem permissão.' using errcode='42501'; end if;
  insert into public.app_push_preferences(user_id,category,enabled) values (uid,p_category,coalesce(p_enabled,true))
  on conflict (user_id,category) do update set enabled=excluded.enabled, updated_at=now();
end $$;

-- ── Entrada única dos módulos ──────────────────────────────────────────────────────────────
-- Quem faz a ação não é avisado dela. Falha aqui nunca desfaz a operação que gerou o aviso.
create or replace function private.app_notify(p_org uuid, p_user uuid, p_module text, p_category text,
  p_key text, p_title text, p_body text, p_data jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_org is null or p_user is null or p_user is not distinct from (select auth.uid()) then return; end if;
  insert into public.app_notifications(organization_id,user_id,module,category,title,body,data,dedupe_key,available_at,created_by)
  values (p_org,p_user,p_module,p_category,left(p_title,120),left(coalesce(p_body,''),400),
    coalesce(p_data,'{}'::jsonb) || jsonb_build_object('module',p_module,'org',p_org),
    p_key, now() + interval '20 seconds', (select auth.uid()))
  on conflict (user_id,dedupe_key) where status='pending' do update set
    -- "Nova jornada" continua sendo o assunto quando as paradas chegam logo em seguida.
    title = case when public.app_notifications.data->>'event'='journey_assigned' then public.app_notifications.title else excluded.title end,
    body = case
      when public.app_notifications.data->>'event'='journey_assigned' then public.app_notifications.body
      when excluded.data->>'event'='job_assigned' and public.app_notifications.data->>'job_id' is distinct from excluded.data->>'job_id'
        then 'Há novas paradas na sua jornada.'
      else excluded.body end,
    data = case when public.app_notifications.data->>'event'='journey_assigned' then public.app_notifications.data else excluded.data end;
exception when others then
  raise warning 'app_notify: %', sqlerrm;
end $$;
revoke all on function private.app_notify(uuid,uuid,text,text,text,text,text,jsonb) from public,anon,authenticated;

-- ── Gatilhos da logística ──────────────────────────────────────────────────────────────────
create or replace function private.logistics_shift_user(p_org uuid, p_shift uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select e.profile_id from public.logistics_shifts s
  join public.logistics_drivers d on d.organization_id=s.organization_id and d.id=s.driver_id
  join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
  where s.organization_id=p_org and s.id=p_shift and s.ended_at is null
$$;
revoke all on function private.logistics_shift_user(uuid,uuid) from public,anon,authenticated;

create or replace function private.app_push_logistics_job()
returns trigger language plpgsql security definer set search_path = '' as $$
declare target uuid; before_shift uuid; kind text; base jsonb; o jsonb; n jsonb;
begin
  kind := case when new.kind='delivery' then 'Entrega' else 'Coleta' end;
  if tg_op='UPDATE' then before_shift := old.shift_id; end if;

  if before_shift is distinct from new.shift_id then
    if before_shift is not null then
      -- Jornada cancelada ou encerrada já tem o próprio aviso (usuário nulo aqui).
      target := private.logistics_shift_user(new.organization_id, before_shift);
      perform private.app_notify(new.organization_id,target,'motorista','cancellations','shift:'||before_shift||':removed',
        'Parada retirada da jornada', kind||' · '||coalesce(new.address,''),
        jsonb_build_object('event','job_removed','shift_id',before_shift,'job_id',new.id));
    end if;
    if new.shift_id is not null and new.status<>'cancelled' then
      target := private.logistics_shift_user(new.organization_id, new.shift_id);
      perform private.app_notify(new.organization_id,target,'motorista','assignments','shift:'||new.shift_id||':assign',
        case when new.kind='delivery' then 'Nova entrega na sua jornada' else 'Nova coleta na sua jornada' end,
        coalesce(new.address,''),
        jsonb_build_object('event','job_assigned','shift_id',new.shift_id,'job_id',new.id));
    end if;
    return new;
  end if;

  if tg_op<>'UPDATE' or new.shift_id is null then return new; end if;
  target := private.logistics_shift_user(new.organization_id, new.shift_id);
  if target is null then return new; end if;
  base := jsonb_build_object('shift_id',new.shift_id,'job_id',new.id);
  o := to_jsonb(old); n := to_jsonb(new);

  if new.status='cancelled' and old.status<>'cancelled' then
    perform private.app_notify(new.organization_id,target,'motorista','cancellations','job:'||new.id||':cancel',
      kind||' cancelada', coalesce(new.address,''), base||jsonb_build_object('event','job_cancelled'));
  elsif (new.window_start,new.window_end) is distinct from (old.window_start,old.window_end) then
    perform private.app_notify(new.organization_id,target,'motorista','changes','job:'||new.id||':change',
      kind||' reagendada', coalesce(new.address,''), base||jsonb_build_object('event','job_rescheduled'));
  elsif (n->>'address',n->>'notes',n->>'pickup_contact',n->>'pickup_phone',n->>'collect_payment')
    is distinct from (o->>'address',o->>'notes',o->>'pickup_contact',o->>'pickup_phone',o->>'collect_payment') then
    perform private.app_notify(new.organization_id,target,'motorista','changes','job:'||new.id||':change',
      'Alteração em uma parada', kind||' · '||coalesce(new.address,''), base||jsonb_build_object('event','job_changed'));
  end if;
  return new;
exception when others then
  raise warning 'app_push_logistics_job: %', sqlerrm;
  return new;
end $$;

create or replace function private.app_push_logistics_shift()
returns trigger language plpgsql security definer set search_path = '' as $$
declare target uuid; base jsonb; planned text;
begin
  select e.profile_id into target from public.logistics_drivers d
    join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
   where d.organization_id=new.organization_id and d.id=new.driver_id;
  if target is null then return new; end if;
  base := jsonb_build_object('shift_id',new.id);
  planned := case when new.planned_start_at is null then '' else
    'Início previsto: '||to_char(new.planned_start_at at time zone 'America/Sao_Paulo','DD/MM "às" HH24:MI') end;

  if tg_op='INSERT' then
    if new.ended_at is null then
      perform private.app_notify(new.organization_id,target,'motorista','assignments','shift:'||new.id||':assign',
        'Nova jornada atribuída', coalesce(nullif(planned,''),'Toque para ver as paradas.'),
        base||jsonb_build_object('event','journey_assigned'));
    end if;
  elsif new.ended_at is not null and old.ended_at is null then
    -- O que ainda não saiu sobre esta jornada deixa de fazer sentido.
    update public.app_notifications set status='skipped', last_error='jornada_encerrada'
     where organization_id=new.organization_id and user_id=target and status='pending' and data->>'shift_id'=new.id::text;
    perform private.app_notify(new.organization_id,target,'motorista','cancellations','shift:'||new.id||':closed',
      case when new.cancel_reason is null then 'Jornada encerrada pela gestão' else 'Jornada cancelada' end,
      coalesce(new.cancel_reason,''), base||jsonb_build_object('event','journey_closed'));
  elsif new.ended_at is null and new.planned_start_at is distinct from old.planned_start_at then
    perform private.app_notify(new.organization_id,target,'motorista','changes','shift:'||new.id||':change',
      'Jornada reagendada', planned, base||jsonb_build_object('event','journey_rescheduled'));
  elsif new.ended_at is null and new.vehicle_id is distinct from old.vehicle_id then
    perform private.app_notify(new.organization_id,target,'motorista','changes','shift:'||new.id||':change',
      'Veículo da jornada alterado', '', base||jsonb_build_object('event','journey_changed'));
  end if;
  return new;
exception when others then
  raise warning 'app_push_logistics_shift: %', sqlerrm;
  return new;
end $$;

-- Rota refeita numa jornada que já tinha rota: a ordem das paradas mudou.
create or replace function private.app_push_logistics_route()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.shift_id is null or not exists (select 1 from public.logistics_route_plans r
     where r.organization_id=new.organization_id and r.shift_id=new.shift_id and r.id<>new.id) then return new; end if;
  perform private.app_notify(new.organization_id,private.logistics_shift_user(new.organization_id,new.shift_id),
    'motorista','changes','shift:'||new.shift_id||':route','Rota da jornada atualizada','Confira a nova ordem das paradas.',
    jsonb_build_object('event','route_changed','shift_id',new.shift_id));
  return new;
exception when others then
  raise warning 'app_push_logistics_route: %', sqlerrm;
  return new;
end $$;

revoke all on function private.app_push_logistics_job() from public,anon,authenticated;
revoke all on function private.app_push_logistics_shift() from public,anon,authenticated;
revoke all on function private.app_push_logistics_route() from public,anon,authenticated;

create or replace trigger zzz_app_push_job after insert or update on public.logistics_jobs
  for each row execute function private.app_push_logistics_job();
create or replace trigger zzz_app_push_shift after insert or update on public.logistics_shifts
  for each row execute function private.app_push_logistics_shift();
create or replace trigger zzz_app_push_route after insert on public.logistics_route_plans
  for each row execute function private.app_push_logistics_route();

-- ── Aviso manual e histórico (CRM) ─────────────────────────────────────────────────────────
create or replace function public.logistics_send_driver_notice_v1(p_org uuid, p_driver uuid, p_message text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); target uuid; message text := btrim(coalesce(p_message,''));
begin
  if uid is null or not (private.can_access_field_tracking(p_org,'field_tracking.view')
     and private.can_access_field_tracking(p_org,'field_tracking.manage')) then
    raise exception 'Sem permissão.' using errcode='42501';
  end if;
  if char_length(message) not between 3 and 300 then raise exception 'Escreva um aviso de 3 a 300 caracteres.'; end if;
  if (select count(*) from public.app_notifications where created_by=uid and category='notices'
       and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Muitos avisos enviados. Aguarde um pouco.';
  end if;
  select e.profile_id into target from public.logistics_drivers d
    join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
   where d.organization_id=p_org and d.id=p_driver and d.is_active and e.is_active;
  if target is null then raise exception 'Motorista sem acesso ao aplicativo.'; end if;
  insert into public.app_notifications(organization_id,user_id,module,category,title,body,data,dedupe_key,created_by)
  values (p_org,target,'motorista','notices','Aviso da operação',message,
    jsonb_build_object('module','motorista','org',p_org,'event','notice'),'notice:'||gen_random_uuid(),uid);
end $$;

create or replace function public.app_push_history_v1(p_org uuid, p_module text default 'motorista', p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or p_module<>'motorista' or not (private.can_access_field_tracking(p_org,'field_tracking.view')
     and private.can_access_field_tracking(p_org,'field_tracking.manage')) then
    raise exception 'Sem permissão.' using errcode='42501';
  end if;
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select n.id, n.category, n.title, n.body, n.status, n.attempts, n.last_error, n.created_at, n.sent_at,
        coalesce(e.full_name,'Usuário') as recipient
      from public.app_notifications n
      left join public.employees e on e.organization_id=n.organization_id and e.profile_id=n.user_id
      where n.organization_id=p_org and n.module=p_module
      order by n.created_at desc limit least(greatest(coalesce(p_limit,50),1),200)) x), '[]'::jsonb),
    'drivers', coalesce((select jsonb_agg(to_jsonb(y) order by y.driver_name) from (
      select d.id as driver_id, e.full_name as driver_name,
        (select count(*) from public.app_push_installations i where i.user_id=e.profile_id and i.enabled) as devices,
        (select max(i.last_seen_at) from public.app_push_installations i where i.user_id=e.profile_id and i.enabled) as last_seen_at
      from public.logistics_drivers d
      join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
      where d.organization_id=p_org and d.is_active and e.is_active limit 500) y), '[]'::jsonb));
end $$;

-- ── Envio (somente o serviço do backend) ───────────────────────────────────────────────────
create or replace function public.app_push_claim_v1(p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.app_notifications%rowtype; devices jsonb; reason text; batch jsonb := '[]'::jsonb;
begin
  -- Um envio interrompido no meio volta para a fila.
  update public.app_notifications n set status='pending'
   where n.status='sending' and n.claimed_at < now() - interval '5 minutes'
     and not exists (select 1 from public.app_notifications p where p.user_id=n.user_id and p.dedupe_key=n.dedupe_key and p.status='pending');
  -- Aviso velho não é enviado (ex.: integração configurada depois).
  update public.app_notifications set status='skipped', last_error='expirada'
   where status='pending' and created_at < now() - interval '12 hours';

  for r in select * from public.app_notifications where status='pending' and available_at<=now()
    order by available_at limit least(greatest(coalesce(p_limit,50),1),100) for update skip locked
  loop
    reason := null; devices := null;
    -- Isolamento por empresa: só quem continua funcionário ativo desta empresa recebe.
    if not exists (select 1 from public.employees e where e.organization_id=r.organization_id and e.profile_id=r.user_id and e.is_active)
       or not exists (select 1 from public.organizations o where o.id=r.organization_id and o.status='active') then
      reason := 'sem_acesso';
    elsif exists (select 1 from public.app_push_preferences p where p.user_id=r.user_id and p.category=r.category and not p.enabled) then
      reason := 'categoria_desativada';
    else
      select jsonb_agg(jsonb_build_object('installation_id',i.installation_id,'token',i.token)) into devices
        from public.app_push_installations i where i.user_id=r.user_id and i.enabled;
      if devices is null then reason := 'sem_dispositivo'; end if;
    end if;
    if reason is not null then
      update public.app_notifications set status='skipped', last_error=reason where id=r.id;
    else
      update public.app_notifications set status='sending', claimed_at=now(), attempts=attempts+1 where id=r.id;
      batch := batch || jsonb_build_array(jsonb_build_object('id',r.id,'category',r.category,'title',r.title,
        'body',r.body,'data',r.data,'devices',devices));
    end if;
  end loop;
  return batch;
end $$;

create or replace function public.app_push_result_v1(p_id uuid, p_results jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.app_notifications%rowtype; sent boolean; retry boolean; detail text;
begin
  select * into r from public.app_notifications where id=p_id and status='sending' for update;
  if not found then return; end if;
  insert into public.app_notification_deliveries(notification_id,installation_id,status,error_code,message_id)
  select p_id,(x->>'installation_id')::uuid,x->>'status',left(x->>'error_code',80),left(x->>'message_id',200)
    from jsonb_array_elements(coalesce(p_results,'[]'::jsonb)) x;
  update public.app_push_installations set enabled=false, disabled_reason='token_invalido'
   where installation_id in (select (x->>'installation_id')::uuid from jsonb_array_elements(coalesce(p_results,'[]'::jsonb)) x
     where x->>'status'='invalid_token');
  select bool_or(x->>'status'='sent'), bool_or(x->>'status'='retry'), max(x->>'error_code')
    into sent, retry, detail from jsonb_array_elements(coalesce(p_results,'[]'::jsonb)) x;
  -- Chegou a algum aparelho: não reenvia (evita aviso repetido nos que já receberam).
  if sent then
    update public.app_notifications set status='sent', sent_at=now(), last_error=null where id=p_id;
  elsif retry and r.attempts<5 and not exists (select 1 from public.app_notifications p
      where p.user_id=r.user_id and p.dedupe_key=r.dedupe_key and p.status='pending') then
    update public.app_notifications set status='pending', last_error=left(detail,80),
      available_at=now() + make_interval(secs => 30 * power(2, r.attempts)) where id=p_id;
  else
    update public.app_notifications set status='failed', last_error=left(coalesce(detail,'sem_resposta'),80) where id=p_id;
  end if;
end $$;

revoke all on function public.app_push_register_v1(uuid,text,text,text) from public,anon;
revoke all on function public.app_push_unregister_v1(uuid) from public,anon;
revoke all on function public.app_push_preferences_v1() from public,anon;
revoke all on function public.app_push_set_preference_v1(text,boolean) from public,anon;
revoke all on function public.logistics_send_driver_notice_v1(uuid,uuid,text) from public,anon;
revoke all on function public.app_push_history_v1(uuid,text,integer) from public,anon;
revoke all on function public.app_push_claim_v1(integer) from public,anon,authenticated;
revoke all on function public.app_push_result_v1(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.app_push_register_v1(uuid,text,text,text) to authenticated;
grant execute on function public.app_push_unregister_v1(uuid) to authenticated;
grant execute on function public.app_push_preferences_v1() to authenticated;
grant execute on function public.app_push_set_preference_v1(text,boolean) to authenticated;
grant execute on function public.logistics_send_driver_notice_v1(uuid,uuid,text) to authenticated;
grant execute on function public.app_push_history_v1(uuid,text,integer) to authenticated;
grant execute on function public.app_push_claim_v1(integer) to service_role;
grant execute on function public.app_push_result_v1(uuid,jsonb) to service_role;

-- ── Mapa ao vivo: salto impossível não move o marcador ─────────────────────────────────────
-- O ponto continua gravado no histórico. A comparação usa o último ponto aceito e vale só por
-- 60 segundos: se o ponto aceito é que estava errado, o seguinte já corrige o mapa.
create or replace function private.ignore_impossible_jump()
returns trigger language plpgsql set search_path = '' as $$
declare elapsed double precision; meters double precision;
begin
  elapsed := extract(epoch from (new.last_recorded_at - old.last_recorded_at));
  if elapsed is null or elapsed <= 0 or elapsed >= 60 then return new; end if;
  meters := 2 * 6371008.8 * asin(least(1, sqrt(
    power(sin(radians(new.latitude - old.latitude) / 2), 2) +
    cos(radians(old.latitude)) * cos(radians(new.latitude)) * power(sin(radians(new.longitude - old.longitude) / 2), 2))));
  -- Mais de 500 m a mais de 200 km/h: erro de GPS, não deslocamento.
  if meters > 500 and meters / elapsed > 55.6 then
    new.latitude := old.latitude; new.longitude := old.longitude; new.accuracy_m := old.accuracy_m;
    new.last_recorded_at := old.last_recorded_at;
  end if;
  return new;
end $$;
revoke all on function private.ignore_impossible_jump() from public,anon,authenticated;
create or replace trigger a_ignore_impossible_jump before update of latitude, longitude on public.field_tracking_units
  for each row when (old.latitude is not null and new.latitude is not null)
  execute function private.ignore_impossible_jump();

-- ── Agendamento ────────────────────────────────────────────────────────────────────────────
create table if not exists private.app_push_worker (
  singleton boolean primary key default true check (singleton),
  token text not null default replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),
  function_url text not null
);
alter table private.app_push_worker enable row level security;
revoke all on table private.app_push_worker from public,anon,authenticated;
insert into private.app_push_worker(function_url)
values ('https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/app-push-dispatch')
on conflict (singleton) do nothing;

-- A Edge Function confere o segredo do agendador aqui, sem segredo novo para configurar.
create or replace function public.app_push_worker_check_v1(p_token text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from private.app_push_worker where token=p_token)
$$;
revoke all on function public.app_push_worker_check_v1(text) from public,anon,authenticated;
grant execute on function public.app_push_worker_check_v1(text) to service_role;

create or replace function private.dispatch_app_push()
returns void language plpgsql security definer set search_path = '' as $$
declare w private.app_push_worker%rowtype;
begin
  if not exists(select 1 from pg_extension where extname='pg_net') then return; end if;
  if not exists(select 1 from public.app_notifications where status in ('pending','sending') and available_at<=now()) then return; end if;
  select * into w from private.app_push_worker where singleton;
  if not found then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 30000)'
    using w.function_url, jsonb_build_object('Content-Type','application/json','x-app-push-key',w.token), '{}'::jsonb;
end $$;
revoke all on function private.dispatch_app_push() from public,anon,authenticated;

create or replace function private.cleanup_app_notifications()
returns void language sql security definer set search_path = '' as $$
  delete from public.app_notifications where created_at < now() - interval '30 days';
  delete from public.app_push_installations where last_seen_at < now() - interval '180 days';
$$;
revoke all on function private.cleanup_app_notifications() from public,anon,authenticated;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('app-push-dispatch','20 seconds','select private.dispatch_app_push();');
    perform cron.schedule('app-notifications-retention','35 4 * * *','select private.cleanup_app_notifications();');
  end if;
end $$;

notify pgrst, 'reload schema';
