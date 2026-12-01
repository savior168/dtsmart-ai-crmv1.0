-- Apply only after the rate-aware API is live. Existing legacy rows are left
-- untouched; every subsequent foreign receipt and reversal must carry its
-- own rate and mathematically matching CNY amount.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.pi_finance_entries
  add constraint pi_finance_entry_receipt_fx_consistent check (
    entry_kind <> 'RECEIPT' or currency = 'CNY'
    or (receipt_fx_cny_per_unit is not null and amount_cny is not null
      and amount_cny = round(amount * receipt_fx_cny_per_unit, 2))
  ) not valid;

commit;
