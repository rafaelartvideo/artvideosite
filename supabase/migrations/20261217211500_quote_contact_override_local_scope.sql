begin;
-- This bypass is an operational authorization of the target company, not a
-- platform-wide administrative privilege. Other platform permissions are unchanged.
do $patch$
declare d text; needle text; replacement text;
begin
 d:=pg_get_functiondef('public.my_organization_permissions(uuid)'::regprocedure);
 needle:='  order by candidate.permission_key;';
 replacement:='  and (candidate.permission_key <> ''orders.quote_contact.override''
    or private.has_organization_permission(target.organization_id, candidate.permission_key))
  order by candidate.permission_key;';
 if position(needle in d)=0 then raise exception 'Contrato de permissões mudou; revise o desbloqueio da OS.';end if;
 if position('candidate.permission_key <> ''orders.quote_contact.override''' in d)=0 then execute replace(d,needle,replacement);end if;
 d:=pg_get_functiondef('private.has_effective_organization_permission(uuid,text)'::regprocedure);
 needle:='  select private.employee_crm_access_now(p_organization_id)';
 replacement:=needle||'
   and (p_permission_key <> ''orders.quote_contact.override''
        or private.has_organization_permission(p_organization_id,p_permission_key))';
 if position(needle in d)=0 then raise exception 'Contrato de permissão efetiva mudou; revise o desbloqueio da OS.';end if;
 if position('p_permission_key <> ''orders.quote_contact.override''' in d)=0 then execute replace(d,needle,replacement);end if;
end
$patch$;
notify pgrst,'reload schema';
commit;
