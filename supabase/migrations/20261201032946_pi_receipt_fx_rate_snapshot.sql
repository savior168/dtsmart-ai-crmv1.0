-- Additive first phase: the currently live application can still write while
-- the new version is building. The rate is captured per receipt, not per PI.
alter table public.pi_finance_entries
  add column receipt_fx_cny_per_unit numeric(20,10)
    check (receipt_fx_cny_per_unit is null or receipt_fx_cny_per_unit > 0);
