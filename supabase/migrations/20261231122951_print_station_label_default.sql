begin;
alter table public.union_print_servers add column default_label_printer text
  check (default_label_printer is null or char_length(default_label_printer) between 1 and 300);
grant select(default_label_printer), update(default_label_printer) on public.union_print_servers to authenticated;
notify pgrst, 'reload schema';
commit;