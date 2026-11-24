begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Keep the two independently authorized, audited corrections as the source of
-- truth, while making a combined UI save atomic if both prices are changed.
create function public.correct_supplier_receipt_prices(
  p_stock_order_id uuid,
  p_allocation_id uuid,
  p_update_purchase_price boolean,
  p_expected_purchase_price_cny numeric,
  p_new_purchase_price_cny numeric,
  p_update_latest_cost boolean,
  p_expected_latest_cost_cny numeric,
  p_new_latest_cost_cny numeric,
  p_reason text
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_update_purchase_price is null or p_update_latest_cost is null then
    raise exception '来源价格更正参数不完整';
  end if;
  if coalesce(p_update_purchase_price, false) = false
    and coalesce(p_update_latest_cost, false) = false then
    raise exception '至少更正一项来源价格';
  end if;
  if (p_update_purchase_price and (p_expected_purchase_price_cny is null or p_new_purchase_price_cny is null))
    or (not p_update_purchase_price and (p_expected_purchase_price_cny is not null or p_new_purchase_price_cny is not null))
    or (p_update_latest_cost and p_new_latest_cost_cny is null)
    or (not p_update_latest_cost and (p_expected_latest_cost_cny is not null or p_new_latest_cost_cny is not null)) then
    raise exception '来源价格更正参数不完整';
  end if;

  -- PostgreSQL executes all calls in this function in one transaction. If the
  -- second correction fails validation, the first correction and its audit
  -- record are rolled back as well.
  if p_update_purchase_price then
    perform public.correct_supplier_receipt_purchase_price(
      p_stock_order_id, p_allocation_id, p_expected_purchase_price_cny,
      p_new_purchase_price_cny, p_reason
    );
  end if;
  if p_update_latest_cost then
    perform public.update_supplier_receipt_latest_cost(
      p_stock_order_id, p_allocation_id, p_expected_latest_cost_cny,
      p_new_latest_cost_cny, p_reason
    );
  end if;
end;
$$;

revoke all on function public.correct_supplier_receipt_prices(uuid,uuid,boolean,numeric,numeric,boolean,numeric,numeric,text)
  from public, anon;
grant execute on function public.correct_supplier_receipt_prices(uuid,uuid,boolean,numeric,numeric,boolean,numeric,numeric,text)
  to authenticated;

commit;
