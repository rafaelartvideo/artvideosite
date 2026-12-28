-- Return orders inherit the original intake evidence, not a new equipment intake.
-- Keep all other persisted rules and the organization boundary intact.
do $patch$
declare
  d text;
  old_part text := 'where service_order_id=p_order_id and organization_id=p_org;';
  new_part text := 'where service_order_id=coalesce(v_order.return_root_id,p_order_id) and organization_id=p_org;';
begin
  select pg_get_functiondef('private.validate_order_rules_v1(uuid,uuid,text,jsonb)'::regprocedure) into d;
  if strpos(d,new_part)>0 and strpos(d,old_part)=0 then return; end if;
  if strpos(d,old_part)=0 or (length(d)-length(replace(d,old_part,'')))/length(old_part)<>1 then
    raise exception 'Unexpected validate_order_rules_v1 definition; refusing to patch';
  end if;
  execute replace(d,old_part,new_part);
end;
$patch$;
