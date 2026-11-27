begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- No existing PI flag or business record is rewritten. The original value is
-- retained for audit; the physical handoff guard applies by creation time.
do $migration$
declare
  definition text := pg_get_functiondef('public.record_stock_shipment_quantities(uuid,jsonb,timestamptz,text,numeric,numeric,numeric)'::regprocedure);
  marker text := 'if pi.payment_shipment_control_required then';
begin
  if length(definition) - length(replace(definition, marker, '')) <> length(marker) then
    raise exception 'Shipment payment guard changed; review cutoff before release';
  end if;
  execute replace(definition, marker,
    'if pi.payment_shipment_control_required and pi.created_at >= timestamptz ''2026-12-01 00:00:00+08'' then');
end;
$migration$;

commit;
