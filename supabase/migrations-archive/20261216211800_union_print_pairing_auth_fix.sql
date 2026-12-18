begin;
-- GoTrue may install admin app_metadata after the initial auth.users insert.
-- The untrusted signup marker only suppresses profile creation; it NEVER grants access.
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path='' as $$
declare default_role_id uuid;
begin
 if new.raw_app_meta_data->>'union_device_type'='print_server'
 or (new.raw_user_meta_data->>'registration_origin'='union_print_device' and new.email ~ '^print-[a-f0-9-]{36}@devices[.]unionworld[.]com[.]br$') then return new; end if;
 if new.raw_user_meta_data->>'registration_origin' in ('marketplace_buyer','artvideo_customer') then return new; end if;
 select id into default_role_id from public.roles where name='FUNCIONARIO' and is_active=true limit 1;
 insert into public.profiles(id,full_name,email,role_id)
 values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),new.email,default_role_id);
 return new;
end $$;
-- Only the backend can release an unsuccessful, still-current reservation.
create function public.release_union_print_pairing(p_server_id uuid,p_reservation uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.union_print_servers s where s.id=p_server_id and s.enabled and s.realtime_user_id is null for update;
 if not found then return false;end if;
 update private.union_print_pairings set reservation=null where server_id=p_server_id and reservation=p_reservation and expires_at>clock_timestamp();
 return found;
end $$;
revoke all on function public.release_union_print_pairing(uuid,uuid) from public,anon,authenticated;
grant execute on function public.release_union_print_pairing(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
