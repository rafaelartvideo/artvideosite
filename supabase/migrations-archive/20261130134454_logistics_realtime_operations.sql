-- Low-volume logistics tables only. Raw GPS positions remain outside this subscription.
alter publication supabase_realtime add table public.logistics_shifts, public.logistics_jobs, public.logistics_route_plans, public.logistics_drivers, public.logistics_vehicles;
