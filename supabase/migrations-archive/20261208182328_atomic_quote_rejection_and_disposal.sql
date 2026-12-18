
begin;
create function public.reject_quote_and_start_disposal_v1(p_organization_id uuid,p_order_id uuid,p_version integer,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare q public.service_order_quote_proposals%rowtype; a jsonb;
begin
 if auth.uid() is null or not private.is_organization_member(p_organization_id) or not private.has_effective_organization_permission(p_organization_id,'orders.complete') then raise exception 'Sem permissão para descarte.' using errcode='42501'; end if;
 select * into q from public.service_order_quote_proposals where organization_id=p_organization_id and service_order_id=p_order_id for update;
 if not found or q.status<>'awaiting_approval' or q.version is distinct from p_version then raise exception 'O orçamento foi alterado. Atualize e confirme novamente.' using errcode='23514'; end if;
 q:=public.manage_service_order_quote_v1(p_organization_id,p_order_id,'reject',jsonb_build_object('reason',p_reason));
 a:=public.start_order_disposal_v1(p_organization_id,p_order_id,'Descarte após reprovação do orçamento: '||q.rejection_reason);
 return jsonb_build_object('quote',to_jsonb(q),'attempt',a);
end; $$;
revoke all on function public.reject_quote_and_start_disposal_v1(uuid,uuid,integer,text) from public,anon;
grant execute on function public.reject_quote_and_start_disposal_v1(uuid,uuid,integer,text) to authenticated;
commit;
