begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The return header is inserted before its lines by record_supplier_return().
-- Defer the handoff notification until the transaction is complete so the
-- notification aggregates the committed return lines, not an empty set.
drop trigger if exists supplier_return_handoff_notify on public.supplier_returns;
create constraint trigger supplier_return_handoff_notify
after insert or update on public.supplier_returns
deferrable initially deferred
for each row execute function public.notify_supplier_return_handoff();

commit;
