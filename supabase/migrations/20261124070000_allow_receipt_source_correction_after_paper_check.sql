begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- A paper verification is an immutable snapshot, not a financial settlement.
-- Source corrections must be allowed to proceed when no payment/expense was
-- posted; changing allocations makes supplier_note_paper_is_current() false,
-- so Finance will see the note as requiring re-verification. Actual settlement
-- and expense guards remain unchanged and still route through Finance review.
do $$
declare
  definition text;
  source_verified_guard text := E'if exists(select 1 from app_private.supplier_note_paper_verifications where delivery_note_id=source_note.id)\n    or exists(select 1 from public.supplier_payments where delivery_note_id=source_note.id)';
  destination_verified_guard text := E'or exists(select 1 from app_private.supplier_note_paper_verifications where delivery_note_id=destination_note.id)\n    or exists(select 1 from public.supplier_payments where delivery_note_id=destination_note.id)';
begin
  definition := pg_get_functiondef(
    'public.correct_shipped_receipt_source(uuid,uuid,integer,uuid,text,date,timestamptz,text)'::regprocedure);
  if strpos(definition,source_verified_guard)=0
    or strpos(definition,destination_verified_guard)=0 then
    raise exception '回货来源更正保护逻辑已变化，请人工复核后迁移';
  end if;
  definition := replace(definition,source_verified_guard,
    'if exists(select 1 from public.supplier_payments where delivery_note_id=source_note.id)');
  definition := replace(definition,destination_verified_guard,
    'or exists(select 1 from public.supplier_payments where delivery_note_id=destination_note.id)');
  execute definition;
end $$;

commit;
