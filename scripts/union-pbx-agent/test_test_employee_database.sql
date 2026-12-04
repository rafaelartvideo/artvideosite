begin;
insert into public.organizations(id,status,organization_type) values('00000000-0000-4000-8000-000000000001','active','parent'),('00000000-0000-4000-8000-000000000002','active','partner');
insert into public.roles values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','Gestor',true),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','Recepcionista',true),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','Recepcionista',true);
insert into public.profiles(id,username,email,is_active) values
 ('20000000-0000-4000-8000-000000000001','manager','manager@example.test',true),
 ('20000000-0000-4000-8000-000000000002','operator','operator@example.test',true),
 ('20000000-0000-4000-8000-000000000003','new-test','employee-30000000-0000-4000-8000-000000000003@auth.unionworld.app',true);
insert into public.organization_members(organization_id,user_id,role_id,status,is_owner) values
 ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','active',false),
 ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','active',false);
insert into public.organization_modules values('00000000-0000-4000-8000-000000000001','employees',true);
insert into public.permissions select gen_random_uuid(),k from unnest(array['employees.create','employees.edit','employees.toggle_active','roles.edit']) k;
insert into public.role_permissions select '10000000-0000-4000-8000-000000000001',id from public.permissions;
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
do $$ declare j jsonb; begin
 j:=public.test_employee_options('00000000-0000-4000-8000-000000000001');
 if j->>'allowed'<>'true' or jsonb_array_length(j->'roles')<>1 or j->'roles'->0->>'name'<>'Recepcionista' then raise exception 'Manager options incorrect: %',j;end if;
 if public.test_employee_options('00000000-0000-4000-8000-000000000002')->>'allowed'<>'false' then raise exception 'Foreign tenant allowed';end if;
 if has_function_privilege(current_user,'public.finish_test_employee_v1(uuid,uuid,uuid,uuid,uuid,text,text)','execute') then raise exception 'Client can invoke provisioning';end if;
end $$;
select set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',true);
do $$ begin
 if public.test_employee_options('00000000-0000-4000-8000-000000000001')->>'allowed'<>'false' then raise exception 'Receptionist allowed';end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub','',true);
set local role service_role;
do $$ begin
 begin
 perform public.finish_test_employee_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','Recepção Teste','recepcao.teste');
 raise exception 'Non-manager provisioning allowed';
 exception when insufficient_privilege then null;end;
 begin
 perform public.finish_test_employee_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','Recepção Teste','recepcao.teste');
 raise exception 'Foreign role allowed';
 exception when insufficient_privilege then null;end;
 perform public.finish_test_employee_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','Recepção Teste','recepcao.teste');
 if not exists(select 1 from public.employees e join public.entities n on n.legacy_employee_id=e.id join public.organization_members m on m.user_id=e.profile_id where e.is_test and e.cpf is null and e.phone is null and n.registration_source='test' and n.document is null and m.status='active' and not m.is_owner) then raise exception 'Test record incomplete';end if;
 begin
 insert into public.employees(id,cpf,is_test) values(gen_random_uuid(),null,false);
 raise exception 'Real record missing CPF accepted';
 exception when check_violation then null;end;
 begin
 insert into public.entity_roles select id,'customer',true from public.entities where registration_source='test';
 raise exception 'Test customer link allowed';
 exception when check_violation then null;end;
end $$;
rollback;
