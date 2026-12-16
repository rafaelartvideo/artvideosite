-- Reproduce Auth inserting user metadata before its admin app_metadata update.
insert into auth.users(id,email,raw_user_meta_data) values('20000000-0000-0000-0000-000000000005','print-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa@devices.unionworld.com.br','{"registration_origin":"union_print_device"}');
do $$begin
 if exists(select 1 from public.profiles where id='20000000-0000-0000-0000-000000000005') then raise exception 'Technical user got employee profile';end if;
 if has_function_privilege('authenticated','public.release_union_print_pairing(uuid,uuid)','execute') then raise exception 'Reservation release exposed';end if;
end$$;
insert into auth.users(id,email,raw_user_meta_data) values('20000000-0000-0000-0000-000000000006','ordinary@example.invalid','{"registration_origin":"union_print_device"}');
do $$begin
 if not exists(select 1 from public.profiles where id='20000000-0000-0000-0000-000000000006') then raise exception 'Normal user profile incorrectly suppressed';end if;
end$$;
