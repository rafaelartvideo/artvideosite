begin;
create or replace function public.remove_mobile_order_evidence_v1(p_session_id uuid,p_link_id uuid)
returns table(media_id uuid,bucket_id text,storage_path text)
language plpgsql security invoker set search_path='' as $$
declare
 s public.device_capture_sessions%rowtype;
 l public.service_order_situation_media%rowtype;
 o public.service_orders%rowtype;
 v_name text;
 v_old_sub text:=current_setting('request.jwt.claim.sub',true);
 v_old_claims text:=current_setting('request.jwt.claims',true);
begin
 select * into s from public.device_capture_sessions where id=p_session_id and purpose='order_checklist' and status='active' and expires_at>now() for update;
 if not found or s.mobile_flow not in ('payment_proof','terminal_return','terminal_disposal') then raise exception 'Conexão de evidências inválida.' using errcode='42501'; end if;
 select * into o from public.service_orders where id=s.service_order_id and organization_id=s.organization_id for update;
 if not found or o.completed_at is not null or o.cancelled_at is not null then raise exception 'A OS já foi encerrada.' using errcode='42501'; end if;
 select * into l from public.service_order_situation_media where id=p_link_id and organization_id=s.organization_id and service_order_id=s.service_order_id and situation_id is null for update;
 if not found then raise exception 'Evidência não encontrada nesta OS.' using errcode='P0002'; end if;
 select lower(btrim(name)) into v_name from public.attachment_types where id=l.attachment_type_id and organization_id=s.organization_id and is_active;
 if v_name is null or not ((s.mobile_flow='payment_proof' and v_name in ('comprovante de pagamento','evidência de entrega','evidencia de entrega')) or (s.mobile_flow='terminal_return' and v_name in ('evidência de devolução','evidencia de devolucao')) or (s.mobile_flow='terminal_disposal' and v_name in ('evidência de descarte','evidencia de descarte'))) then raise exception 'Evidência fora do escopo da conexão.' using errcode='42501'; end if;
 if not exists(select 1 from public.organization_members m where m.organization_id=s.organization_id and m.user_id=s.created_by and m.status='active') then raise exception 'Acesso removido.' using errcode='42501'; end if;
 -- Reutiliza a mesma autorização e limpeza do CRM, sob a identidade do dono da sessão.
 perform set_config('request.jwt.claim.sub',s.created_by::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',s.created_by::text,'role','authenticated')::text,true);
 return query select * from public.remove_service_order_situation_media_and_cleanup(l.id);
 perform set_config('request.jwt.claim.sub',coalesce(v_old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(v_old_claims,''),true);
 update public.device_capture_sessions set order_updated_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id;
end $$;
revoke all on function public.remove_mobile_order_evidence_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.remove_mobile_order_evidence_v1(uuid,uuid) to service_role;
commit;