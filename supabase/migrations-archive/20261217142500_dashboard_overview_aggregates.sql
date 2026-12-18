begin;
-- The calling user's existing row-level policies remain authoritative.
create or replace function public.load_dashboard_overview_aggregate_v1(
 p_organization_id uuid,p_period_days integer,p_section text,p_metrics boolean,p_movement boolean,p_alerts boolean
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 v_since timestamptz:=now()-make_interval(days=>p_period_days);
 v_today date:=(now() at time zone 'America/Maceio')::date;
 v_result jsonb:='{}'::jsonb;
 v_trend jsonb:='[]'::jsonb;
begin
 if p_organization_id is null or p_period_days is null or p_period_days not between 1 and 365 or p_section is null or p_section not in ('orders','registrations','inventory','agenda','quotes') then
  raise exception 'Filtro inválido' using errcode='22023';
 end if;
 if p_section='orders' then
  if p_metrics then
   select jsonb_build_object('opened',count(*) filter(where o.created_at>=v_since),
    'active',count(*) filter(where o.completed_at is null),
    'completed',count(*) filter(where o.completed_at>=v_since),
    'revenue',coalesce(sum(o.final_total) filter(where o.completed_at>=v_since),0))
   into v_result from public.service_orders o where o.organization_id=p_organization_id;
  end if;
  if p_alerts then
   v_result:=v_result||jsonb_build_object('waiting',(
    select count(*) from public.service_orders o
    left join public.order_statuses s on s.id=o.status_id and s.organization_id=p_organization_id
    left join public.os_situations si on si.id=o.situation_id and si.organization_id=p_organization_id
    where o.organization_id=p_organization_id and o.completed_at is null
     and (coalesce(s.name,'') ~* 'aguard|client|pendent' or coalesce(si.name,'') ~* 'aguard|client|pendent')));
  end if;
  if p_movement then
   select coalesce(jsonb_agg(jsonb_build_object('name',event_day,'value',n) order by event_day),'[]'::jsonb) into v_trend
   from (select (created_at at time zone 'America/Maceio')::date as event_day,count(*) as n from public.service_orders
    where organization_id=p_organization_id and created_at>=v_since group by 1) d;
  end if;
 elsif p_section='registrations' and p_metrics then
  select jsonb_build_object('new',count(*)) into v_result from public.entities where organization_id=p_organization_id and created_at>=v_since;
 elsif p_section='inventory' and (p_metrics or p_alerts) then
  select jsonb_build_object('low',count(*) filter(where coalesce(quantity,0)>0 and coalesce(quantity,0)<=coalesce(min_quantity,0)),
   'out',count(*) filter(where coalesce(quantity,0)<=0)) into v_result from public.inventory_items
   where organization_id=p_organization_id and is_active is distinct from false;
 elsif p_section='agenda' and (p_metrics or p_alerts) then
  select jsonb_build_object('today',count(*)) into v_result from public.appointments where organization_id=p_organization_id and appointment_date=v_today;
 elsif p_section='quotes' and p_movement then
  select coalesce(jsonb_agg(jsonb_build_object('name',event_day,'value',n) order by event_day),'[]'::jsonb) into v_trend
   from (select (created_at at time zone 'America/Maceio')::date as event_day,count(*) as n from public.quote_requests
    where organization_id=p_organization_id and created_at>=v_since group by 1) d;
 end if;
 return v_result||jsonb_build_object('trend',v_trend);
end $$;
revoke all on function public.load_dashboard_overview_aggregate_v1(uuid,integer,text,boolean,boolean,boolean) from public,anon;
grant execute on function public.load_dashboard_overview_aggregate_v1(uuid,integer,text,boolean,boolean,boolean) to authenticated;

-- Drilldowns return only one small page, with the same metric predicates.
create or replace function public.load_dashboard_overview_detail_v1(
 p_organization_id uuid,p_period_days integer,p_kind text,p_offset integer
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 v_since timestamptz:=now()-make_interval(days=>p_period_days);
 v_today date:=(now() at time zone 'America/Maceio')::date;
 v_rows jsonb;
begin
 if p_organization_id is null or p_period_days is null or p_period_days not between 1 and 365 or p_offset is null or p_offset<0 or p_kind is null or p_kind not in ('opened','active','revenue','new','stock','today') then
  raise exception 'Filtro inválido' using errcode='22023';
 end if;
 if p_kind in ('opened','active','revenue') then
  select coalesce(jsonb_agg(to_jsonb(r) order by r.sort_at desc,r.id desc),'[]'::jsonb) into v_rows from (
   select o.id,'OS '||coalesce(o.os_number::text,left(o.id::text,8)) title,coalesce(c.full_name,'Cliente não informado') subtitle,
    case when p_kind='revenue' then coalesce(o.final_total,0) else null end amount,
    case when p_kind='revenue' then o.completed_at else o.created_at end sort_at
   from public.service_orders o left join public.customers c on c.id=o.customer_id and c.organization_id=p_organization_id
   where o.organization_id=p_organization_id and (case p_kind when 'opened' then o.created_at>=v_since when 'active' then o.completed_at is null else o.completed_at>=v_since end)
   order by sort_at desc,o.id desc offset p_offset limit 26
  ) r;
 elsif p_kind='new' then
  select coalesce(jsonb_agg(to_jsonb(r) order by r.sort_at desc,r.id desc),'[]'::jsonb) into v_rows from (
   select id,name title,person_type::text subtitle,created_at sort_at from public.entities
   where organization_id=p_organization_id and created_at>=v_since order by created_at desc,id desc offset p_offset limit 26
  ) r;
 elsif p_kind='stock' then
  select coalesce(jsonb_agg(to_jsonb(r) order by r.title,r.id),'[]'::jsonb) into v_rows from (
   select id,name title,concat('Saldo: ',coalesce(quantity,0),' ',coalesce(unit,'un')) subtitle
   from public.inventory_items where organization_id=p_organization_id and is_active is distinct from false
   and (coalesce(quantity,0)<=0 or coalesce(quantity,0)<=coalesce(min_quantity,0))
   order by name,id offset p_offset limit 26
  ) r;
 else
  select coalesce(jsonb_agg(to_jsonb(r) order by r.sort_at nulls last,r.id),'[]'::jsonb) into v_rows from (
   select a.id,coalesce(c.full_name,'Cliente não informado') title,
    concat_ws(' · ',a.start_time::text,s.name) subtitle,a.start_time sort_at
   from public.appointments a left join public.customers c on c.id=a.customer_id and c.organization_id=p_organization_id
   left join public.appointment_situations s on s.id=a.situation_id and s.organization_id=p_organization_id
   where a.organization_id=p_organization_id and a.appointment_date=v_today
   order by a.start_time nulls last,a.id offset p_offset limit 26
  ) r;
 end if;
 return v_rows;
end $$;
revoke all on function public.load_dashboard_overview_detail_v1(uuid,integer,text,integer) from public,anon;
grant execute on function public.load_dashboard_overview_detail_v1(uuid,integer,text,integer) to authenticated;
commit;
