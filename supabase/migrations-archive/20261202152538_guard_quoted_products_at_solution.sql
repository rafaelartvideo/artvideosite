create or replace function private.guard_quoted_products_at_solution()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_mismatch text;
begin
  if old.is_solved is true or new.is_solved is not true then return new; end if;
  if not exists(select 1 from public.service_order_quote_proposals q
    where q.service_order_id=new.id and q.organization_id=new.organization_id and q.status='approved' and q.applied_at is not null) then return new; end if;
  -- Stock custody is in base units; the commercial quantity can be in boxes.
  with expected as (
    select i.inventory_item_id, min(i.title_snapshot) as label,
      sum(i.quantity::numeric * case when lower(coalesce(i.unit_snapshot,''))='cx'
        then greatest(1,coalesce(p.conversion_factor,1)) else 1 end) as quantity
    from public.service_order_items i
    join public.inventory_items p on p.id=i.inventory_item_id and p.organization_id=new.organization_id
    where i.service_order_id=new.id and i.organization_id=new.organization_id and i.item_type='product'
    group by i.inventory_item_id
  ), used as (
    select u.inventory_item_id,sum(u.quantity) quantity
    from public.service_order_used_items u
    where u.service_order_id=new.id and u.organization_id=new.organization_id
    group by u.inventory_item_id
  )
  select string_agg(format('%s (orçado: %s; utilizado: %s)',e.label,e.quantity,coalesce(u.quantity,0)), '; ' order by e.label)
  into v_mismatch from expected e left join used u using(inventory_item_id)
  where e.quantity is distinct from coalesce(u.quantity,0);
  if v_mismatch is not null then
    raise exception 'Solicite, receba e registre as quantidades dos produtos do orçamento antes de solucionar: %. Se a execução mudou, renegocie o orçamento.',left(v_mismatch,700) using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_quoted_products_at_solution() from public,anon,authenticated;
create trigger guard_quoted_products_at_solution
before update of is_solved on public.service_orders
for each row execute function private.guard_quoted_products_at_solution();
