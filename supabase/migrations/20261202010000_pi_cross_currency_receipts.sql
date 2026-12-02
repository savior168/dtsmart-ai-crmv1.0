-- Keep historical entries intact. New receipts record both the actual bank
-- currency and the amount credited against the PI currency.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.pi_finance_entries
  add column receipt_fx_order_per_unit numeric(20,10)
    check (receipt_fx_order_per_unit is null or receipt_fx_order_per_unit > 0);

alter table public.pi_finance_entries drop constraint pi_finance_entry_cny_presence;
alter table public.pi_finance_entries add constraint pi_finance_entry_cny_presence check (
  (entry_kind = 'RECEIPT' and (currency <> 'CNY' or amount_cny = amount))
  or (entry_kind <> 'RECEIPT' and currency = 'CNY' and amount_cny = amount)
) not valid;

alter table public.pi_finance_entries add constraint pi_finance_entry_order_fx_consistent check (
  entry_kind <> 'RECEIPT'
  or (receipt_fx_order_per_unit is null and applied_order_amount = amount)
  or (receipt_fx_order_per_unit is not null
    and applied_order_amount = round(amount * receipt_fx_order_per_unit, 2))
) not valid;

create or replace function public.lock_stock_on_pi_receipt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  pi_currency text;
  account_currency text;
  account_active boolean;
begin
  if new.entry_kind = 'RECEIPT' then
    select currency into pi_currency from public.sales_orders where id = new.sales_order_id;
    if pi_currency is null then raise exception 'PI不存在'; end if;
    if new.direction = 1 then
      select currency, active into account_currency, account_active
        from public.pi_payment_accounts where id = new.payment_account_id;
      if account_currency is null or account_active is not true or account_currency <> new.currency then
        raise exception '请选择与实际入账币种一致的启用收款账户';
      end if;
    end if;
    if new.currency = pi_currency then
      if new.receipt_fx_order_per_unit is not null or new.applied_order_amount is distinct from new.amount then
        raise exception '同币种回款抵扣金额须等于实际到账金额';
      end if;
    elsif new.receipt_fx_order_per_unit is null or new.applied_order_amount is distinct from
      round(new.amount * new.receipt_fx_order_per_unit, 2) then
      raise exception '跨币种回款须登记抵扣PI的汇率和金额';
    end if;
    if new.currency = 'CNY' and new.amount_cny is distinct from new.amount then
      raise exception '人民币到账金额与折算金额不一致';
    end if;
    if new.currency <> 'CNY' and (new.receipt_fx_cny_per_unit is null or new.amount_cny is distinct from
      round(new.amount * new.receipt_fx_cny_per_unit, 2)) then
      raise exception '外币回款须登记人民币折算汇率和金额';
    end if;
    if pi_currency = 'CNY' and new.applied_order_amount is distinct from new.amount_cny then
      raise exception '人民币PI抵扣金额须与本笔人民币折算金额一致';
    end if;
    perform 1 from public.stock_orders where sales_order_id = new.sales_order_id for update;
  end if;
  return new;
end $$;
revoke all on function public.lock_stock_on_pi_receipt() from public,anon,authenticated;

create or replace function public.audit_pi_finance_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
  values(new.created_by,
    case when new.direction = -1 then 'PI_FINANCE_REVERSAL' else 'PI_FINANCE_ENTRY' end,
    'sales_order',new.sales_order_id,
    jsonb_build_object('entry_id',new.id,'kind',new.entry_kind,'currency',new.currency,
      'amount',new.amount,'amount_cny',new.amount_cny,'applied_order_amount',new.applied_order_amount,
      'receipt_fx_cny_per_unit',new.receipt_fx_cny_per_unit,
      'receipt_fx_order_per_unit',new.receipt_fx_order_per_unit,
      'payment_account_id',new.payment_account_id,'reverses_entry_id',new.reverses_entry_id));
  return new;
end $$;
revoke all on function public.audit_pi_finance_entry() from public,anon,authenticated;

-- The shipment RPC sums applied_order_amount, which is always in PI currency.
-- Remove only the obsolete assertion that the bank currency equals PI currency.
do $migration$
declare
  definition text := pg_get_functiondef('public.record_stock_shipment_quantities(uuid,jsonb,timestamptz,text,numeric,numeric,numeric)'::regprocedure);
  old_guard text := $old$    if exists (select 1 from public.pi_finance_entries e where e.sales_order_id=pi.id
        and e.entry_kind='RECEIPT' and e.currency is distinct from pi.currency) then
      raise exception 'PI回款币种与订单不一致，请财务核对';
    end if;
$old$;
begin
  if length(definition) - length(replace(definition, old_guard, '')) <> length(old_guard) then
    raise exception '发货函数已变化，须人工复核跨币种回款守卫';
  end if;
  execute replace(definition, old_guard, '');
end;
$migration$;
commit;
