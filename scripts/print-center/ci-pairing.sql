-- Run after the original print checks and the pairing migration.
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
select public.issue_union_print_pairing('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',null) as pairing \gset
select set_config('test.pairing', :'pairing',false);
reset role;
do $$begin
 if has_function_privilege('authenticated','public.reserve_union_print_pairing(text)','execute') or has_function_privilege('anon','public.issue_union_print_pairing(uuid,uuid,text)','execute') then raise exception 'Pairing privileges too broad';end if;
 if exists(select 1 from public.union_print_servers where id='30000000-0000-0000-0000-000000000001' and realtime_user_id is not null) then raise exception 'Old binding retained';end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',false);
do $$declare rejected boolean:=false;begin
 begin perform public.issue_union_print_pairing('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',null);exception when raise_exception then rejected:=true;end;
 if not rejected then raise exception 'Cross tenant pairing accepted';end if;
end$$;
reset role;
do $$declare code text:=current_setting('test.pairing')::jsonb->>'code'; reservation jsonb;begin
 reservation:=public.reserve_union_print_pairing(code);
 if reservation is null or public.reserve_union_print_pairing(code) is not null then raise exception 'Code not single-use';end if;
 insert into auth.users(id,raw_app_meta_data,email) values('20000000-0000-0000-0000-000000000004','{"union_device_type":"print_server","union_print_server_id":"30000000-0000-0000-0000-000000000001"}','test@devices.unionworld.com.br');
 if exists(select 1 from public.profiles where id='20000000-0000-0000-0000-000000000004') then raise exception 'Device got employee profile';end if;
 if not public.finish_union_print_pairing('30000000-0000-0000-0000-000000000001',(reservation->>'reservation')::uuid,'20000000-0000-0000-0000-000000000004',encode(sha256(convert_to(repeat('c',64),'UTF8')),'hex')) then raise exception 'Pairing completion failed';end if;
 if public.reserve_union_print_pairing(code) is not null then raise exception 'Code reusable';end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000004',false);
do $$begin
 if public.bind_union_print_server('30000000-0000-0000-0000-000000000001',repeat('c',64),'["L42"]') is null then raise exception 'New device login failed';end if;
 if exists(select id from public.union_print_servers) then raise exception 'Device has manager access';end if;
end$$;
reset role;
