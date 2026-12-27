-- On legacy inserts these tables inherit organization_id from the parent OS.
-- Run the receiving guard after that normalization, preserving tenant checks.
alter trigger aac_guard_pending_order_related_execution on public.service_order_items rename to zz_guard_pending_order_related_execution;
alter trigger aac_guard_pending_order_related_execution on public.service_order_part_requests rename to zz_guard_pending_order_related_execution;
alter trigger aac_guard_pending_order_related_execution on public.service_order_used_items rename to zz_guard_pending_order_related_execution;
