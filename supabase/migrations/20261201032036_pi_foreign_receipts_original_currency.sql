-- New foreign receipts are recorded in the PI currency. The API writes NULL for
-- CNY until actually evidenced; retain compatibility with the prior deployment
-- during the schema-first rollout and with historical foreign receipt entries.
alter table public.pi_finance_entries alter column amount_cny drop not null;
alter table public.pi_finance_entries drop constraint if exists pi_finance_entries_amount_cny_check;
alter table public.pi_finance_entries add constraint pi_finance_entries_amount_cny_check
  check (amount_cny is null or amount_cny > 0);
alter table public.pi_finance_entries add constraint pi_finance_entry_cny_presence check (
  (entry_kind = 'RECEIPT' and ((currency = 'CNY' and amount_cny is not null and amount_cny = amount)
    or currency <> 'CNY'))
  or (entry_kind <> 'RECEIPT' and currency = 'CNY' and amount_cny is not null and amount_cny = amount)
);

-- Finance may adjust commission without rewriting the calculated gross profit.
-- An adjustment is valid only for the exact order/cost/receipt snapshot it reviewed.
create table public.pi_finance_commission_adjustments (
  id uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references public.sales_orders(id) on delete restrict,
  snapshot_hash text not null check (snapshot_hash ~ '^[0-9a-f]{64}$'),
  amount_cny numeric(16,2) not null check (amount_cny >= 0),
  reason text not null check (char_length(btrim(reason)) between 2 and 500),
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index pi_finance_commission_adjustments_order_idx
  on public.pi_finance_commission_adjustments(sales_order_id, created_at desc, id desc);
alter table public.pi_finance_commission_adjustments enable row level security;
revoke all on public.pi_finance_commission_adjustments from public, anon, authenticated;
grant select, insert on public.pi_finance_commission_adjustments to service_role;
