create function public.logistics_performance(p_org uuid,p_from timestamptz,p_to timestamptz)
returns table(group_type text,group_id uuid,group_name text,shifts bigint,km numeric,expenses numeric,fuel_liters numeric,pickups bigint,deliveries bigint,on_time bigint,measured bigint,avg_pickup_minutes numeric,avg_delivery_minutes numeric)
language sql stable security invoker set search_path='' as $$
 with eligible as (
  select s.* from public.logistics_shifts s
  where s.organization_id=p_org and s.ended_at>=p_from and s.ended_at<p_to and p_to>p_from and p_to<=p_from+interval '366 days'
  and private.can_access_field_tracking(p_org,'field_tracking.view') and private.can_access_field_tracking(p_org,'field_tracking.manage')
 ), costs as (
  select e.shift_id,sum(e.amount) as amount,sum(e.liters) filter(where e.category='fuel') as liters
  from public.logistics_expenses e join eligible s on s.id=e.shift_id and s.organization_id=e.organization_id group by e.shift_id
 ), ops as (
  select j.shift_id,count(*) filter(where j.kind='pickup' and j.status='received') as pickups,count(*) filter(where j.kind='delivery' and j.status='delivered') as deliveries,
  count(*) filter(where j.arrived_at is not null and j.arrived_at<=j.window_end) as on_time,count(*) filter(where j.arrived_at is not null) as measured,
  sum(extract(epoch from (j.collected_at-j.arrived_at))/60) filter(where j.kind='pickup' and j.collected_at>=j.arrived_at) as pickup_minutes,
  count(*) filter(where j.kind='pickup' and j.collected_at>=j.arrived_at) as pickup_count,
  sum(extract(epoch from (j.finished_at-j.arrived_at))/60) filter(where j.kind='delivery' and j.finished_at>=j.arrived_at) as delivery_minutes,
  count(*) filter(where j.kind='delivery' and j.finished_at>=j.arrived_at) as delivery_count
  from public.logistics_jobs j join eligible s on s.id=j.shift_id and s.organization_id=j.organization_id where j.status in ('received','delivered') group by j.shift_id
 ), per_shift as (
 select s.id,s.driver_id,s.vehicle_id,greatest(0,s.final_odometer_km-s.initial_odometer_km) as km,coalesce(c.amount,0) as amount,coalesce(c.liters,0) as liters,
 coalesce(o.pickups,0) as pickups,coalesce(o.deliveries,0) as deliveries,coalesce(o.on_time,0) as on_time,coalesce(o.measured,0) as measured,
 o.pickup_minutes,o.pickup_count,o.delivery_minutes,o.delivery_count
 from eligible s left join costs c on c.shift_id=s.id left join ops o on o.shift_id=s.id
 ), grouped as (
 select 'driver'::text as gt,d.id as gid,coalesce(e.full_name,'Motorista') as gn,p.*
 from per_shift p join public.logistics_drivers d on d.id=p.driver_id and d.organization_id=p_org left join public.employees e on e.id=d.employee_id and e.organization_id=p_org
 union all
 select 'vehicle',v.id,v.name||' · '||v.plate,p.* from per_shift p join public.logistics_vehicles v on v.id=p.vehicle_id and v.organization_id=p_org
 )
 select gt,gid,gn,count(*),sum(g.km),sum(g.amount),sum(g.liters),sum(g.pickups)::bigint,sum(g.deliveries)::bigint,sum(g.on_time)::bigint,sum(g.measured)::bigint,
 round(sum(g.pickup_minutes)/nullif(sum(g.pickup_count),0),1),round(sum(g.delivery_minutes)/nullif(sum(g.delivery_count),0),1)
 from grouped g group by gt,gid,gn order by gt,gn
$$;
revoke all on function public.logistics_performance(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.logistics_performance(uuid,timestamptz,timestamptz) to authenticated;
