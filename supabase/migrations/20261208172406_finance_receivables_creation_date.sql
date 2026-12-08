begin;
do $patch$
declare d text; n text;
begin
 select pg_get_functiondef('public.search_financial_entry_page_ids_v4(uuid,text,integer,integer,text,text,text,text,text,date,date,text,text,uuid)'::regprocedure) into d;
 n:=replace(d,$old$and (p_date_from is null or exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date >= p_date_from))
      and (p_date_to is null or exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date <= p_date_to))$old$,$new$and (p_date_from is null or case when p_entry_type='receivable'
        then entry.created_at >= (p_date_from::timestamp at time zone 'America/Maceio')
        else exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date >= p_date_from) end)
      and (p_date_to is null or case when p_entry_type='receivable'
        then entry.created_at < ((p_date_to+1)::timestamp at time zone 'America/Maceio')
        else exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date <= p_date_to) end)$new$);
 if n=d then raise exception 'Filtro de datas alterado; revisar migração.';end if;
 d:=n;
 n:=replace(d,$old$case when p_sort = 'oldest' then ranked.issue_date end$old$,$new$case when p_sort = 'oldest' and p_entry_type <> 'receivable' then ranked.issue_date end$new$);
 n:=replace(n,$old$case when p_sort <> 'oldest' then ranked.issue_date end$old$,$new$case when p_sort <> 'oldest' and p_entry_type <> 'receivable' then ranked.issue_date end$new$);
 if n=d then raise exception 'Ordenação alterada; revisar migração.';end if;
 execute n;
end $patch$;
notify pgrst,'reload schema';
commit;