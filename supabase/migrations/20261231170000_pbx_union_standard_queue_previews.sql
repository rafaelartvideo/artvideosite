-- Only the platform-owned standard sample is shared; tenant paths stay isolated.
CREATE OR REPLACE FUNCTION private.pbx_queue_preview_access(p_name text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
begin
 if p_name ~ '^standard/periodic_(feminino|masculino)\.wav$' then
   return private.pbx_voice_preview_access('boas_vindas_feminino.wav',false);
 end if;
 if p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(periodic|wait)_(feminino|masculino)\.wav$' then return false;end if;
 return private.pbx_has_permission(split_part(p_name,'/',1)::uuid,'pbx.view');
end;$function$;
