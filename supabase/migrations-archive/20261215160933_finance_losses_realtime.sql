do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='financial_losses') then
    alter publication supabase_realtime add table public.financial_losses;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='service_order_terminal_closures') then
    alter publication supabase_realtime add table public.service_order_terminal_closures;
  end if;
end $$;
