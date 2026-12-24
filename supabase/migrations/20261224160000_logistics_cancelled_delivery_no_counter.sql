begin;
-- Entrega cancelada não trava mais a conclusão da OS nem exige confirmar retirada na assistência.
-- Operações em aberto continuam bloqueando. Recibos de retirada já gravados são preservados.
create or replace function private.order_logistics_completion_error(p_org uuid,p_order uuid)
returns text language plpgsql stable security definer set search_path='' as $$
begin
 if exists(select 1 from public.logistics_jobs where organization_id=p_org and order_id=p_order and status not in ('received','delivered','cancelled')) then
  return 'Confirme o recebimento ou a entrega na logística antes de concluir a OS.';
 end if;
 return null;
end $$;
revoke all on function private.order_logistics_completion_error(uuid,uuid) from public,anon,authenticated;
commit;
