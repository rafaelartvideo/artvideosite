begin;
-- Pausing a print server is reversible. Only token rotation revokes the binding.
create or replace function private.clear_union_print_server_binding() returns trigger language plpgsql set search_path='' as $$
begin
 if new.token_hash is distinct from old.token_hash then
  new.realtime_user_id:=null;new.last_seen_at:=null;new.printers:='[]'::jsonb;
 end if;
 return new;
end;$$;
create or replace function private.revoke_union_print_pairing() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not new.enabled or new.token_hash is distinct from old.token_hash then
   delete from private.union_print_pairings where server_id=new.id;
   update private.union_print_dispatch set status=case when status='processing' then 'uncertain' else 'expired' end,pages='[]',completed_at=clock_timestamp()
   where server_id=new.id and status in ('pending','processing');
 elsif not old.enabled and new.enabled then
   -- Wake an already connected agent so it reconciles immediately.
   begin
    perform realtime.send('{}'::jsonb,'wake','union-print-crm:'||new.id::text,true);
   exception when others then raise warning 'Print resume wake unavailable; agent will reconnect normally';
   end;
 end if;
 return new;
end;$$;
commit;
