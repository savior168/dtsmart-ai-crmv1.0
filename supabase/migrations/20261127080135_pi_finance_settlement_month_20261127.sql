begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- An absent row means the PI confirmation month. Only explicit finance changes
-- are stored, so historical orders are not rewritten by this migration.
create table public.pi_finance_settlement_months (
  sales_order_id uuid primary key references public.sales_orders(id) on delete restrict,
  settlement_month date not null check (extract(day from settlement_month) = 1),
  updated_by uuid not null references public.users(id) on delete restrict,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.pi_finance_settlement_months enable row level security;
revoke all on public.pi_finance_settlement_months from public, anon, authenticated;
grant select, insert, update on public.pi_finance_settlement_months to service_role;

create function public.audit_pi_finance_settlement_month() returns trigger
language plpgsql security definer set search_path = '' as $$
declare previous_month date;
begin
  if tg_op = 'UPDATE' then
    previous_month := old.settlement_month;
  end if;
  insert into public.audit_logs(user_id, action, target_type, target_id, content)
  values(new.updated_by, 'PI_SETTLEMENT_MONTH', 'sales_order', new.sales_order_id,
    jsonb_build_object('before', previous_month, 'after', new.settlement_month));
  return new;
end $$;
revoke all on function public.audit_pi_finance_settlement_month() from public, anon, authenticated;
create trigger pi_finance_settlement_month_audit
  after insert or update on public.pi_finance_settlement_months
  for each row execute function public.audit_pi_finance_settlement_month();

commit;
