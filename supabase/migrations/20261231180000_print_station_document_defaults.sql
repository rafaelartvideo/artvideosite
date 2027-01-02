begin;
alter table public.union_print_servers
 add column default_document_printer text check(default_document_printer is null or char_length(default_document_printer) between 1 and 300),
 add column default_receipt_printer text check(default_receipt_printer is null or char_length(default_receipt_printer) between 1 and 300);
alter table public.union_print_servers
 add constraint union_print_distinct_document_defaults check(
  (default_document_printer is null or default_document_printer is distinct from default_label_printer)
  and (default_receipt_printer is null or (default_receipt_printer is distinct from default_label_printer and default_receipt_printer is distinct from default_document_printer))
 );
alter table public.union_print_jobs add column document_kind text check(document_kind in ('a4','receipt'));
grant select(default_document_printer,default_receipt_printer), update(default_document_printer,default_receipt_printer) on public.union_print_servers to authenticated;
notify pgrst,'reload schema';
commit;
