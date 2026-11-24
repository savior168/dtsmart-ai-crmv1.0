begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Price facts belong to the supplier delivery-note allocation, not to the PI
-- line: the same PI line can be received from multiple suppliers at different
-- purchase and warehouse-verified cost prices. Legacy rows intentionally stay
-- NULL; copying the old line/source cost would fabricate provenance.
alter table public.supplier_receipt_allocations
  add column if not exists warehouse_actual_unit_cost_cny numeric(14,2)
    check (warehouse_actual_unit_cost_cny is null or warehouse_actual_unit_cost_cny between 0 and 999999999999.99);

alter table public.supplier_receipt_source_change_requests
  add column if not exists destination_purchase_unit_price_cny numeric(14,2)
    check (destination_purchase_unit_price_cny is null or destination_purchase_unit_price_cny between 0 and 999999999999.99),
  add column if not exists destination_latest_cost_cny numeric(14,2)
    check (destination_latest_cost_cny is null or destination_latest_cost_cny between 0 and 999999999999.99);

create function public.update_supplier_receipt_latest_cost(
  p_stock_order_id uuid, p_allocation_id uuid,
  p_expected_cost_cny numeric, p_new_cost_cny numeric, p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  actor public.users;
  stock public.stock_orders;
  allocation public.supplier_receipt_allocations;
  line public.stock_order_items;
begin
  select * into actor from public.users where id = auth.uid() and status = 'ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('stock.actual_cost.edit') then
    raise exception '无回货来源最新成本价修改权限';
  end if;
  if p_new_cost_cny is null or p_new_cost_cny < 0
    or p_new_cost_cny > 999999999999.99
    or p_new_cost_cny <> round(p_new_cost_cny, 2)
    or char_length(btrim(coalesce(p_reason, ''))) not between 2 and 500 then
    raise exception '请填写有效最新成本价及2至500字修改原因';
  end if;
  select * into stock from public.stock_orders where id = p_stock_order_id for update;
  if stock.id is null or stock.archived_at is not null or stock.status in ('DRAFT','CANCELLED') then
    raise exception '备货单不存在或当前状态不可修改';
  end if;
  select a.* into allocation
    from public.supplier_receipt_allocations a
    join public.stock_order_items i on i.id = a.stock_order_item_id
    where a.id = p_allocation_id and i.stock_order_id = stock.id
    for update of a;
  if allocation.id is null or allocation.quantity <= 0
    or allocation.correction_of is not null or allocation.return_reversal_of is not null then
    raise exception '仅可修改正向回货来源记录的最新成本价';
  end if;
  if exists (select 1 from public.supplier_receipt_allocations c where c.correction_of = allocation.id) then
    raise exception '此来源已有拆分更正，请分别修改更正后各来源的最新成本价';
  end if;
  if allocation.warehouse_actual_unit_cost_cny is distinct from p_expected_cost_cny then
    raise exception '该供应商送货单的最新成本价已变化，请刷新后重试';
  end if;
  if allocation.warehouse_actual_unit_cost_cny = p_new_cost_cny then
    raise exception '最新成本价没有变化';
  end if;
  select * into line from public.stock_order_items where id = allocation.stock_order_item_id;
  update public.supplier_receipt_allocations
    set warehouse_actual_unit_cost_cny = p_new_cost_cny where id = allocation.id;
  update public.stock_orders set updated_at = now(), updated_by = actor.id where id = stock.id;
  insert into public.audit_logs(user_id, action, target_type, target_id, content)
  values (actor.id, 'SUPPLIER_RECEIPT_LATEST_COST_CORRECTED', 'stock_order', stock.id,
    jsonb_build_object('allocation_id', allocation.id, 'item_id', line.id,
      'line_number', line.line_number, 'delivery_note_id', allocation.delivery_note_id,
      'quantity', allocation.quantity, 'before_cny', allocation.warehouse_actual_unit_cost_cny,
      'after_cny', p_new_cost_cny, 'reason', btrim(p_reason)));
end;
$$;
revoke all on function public.update_supplier_receipt_latest_cost(uuid,uuid,numeric,numeric,text)
  from public, anon;
grant execute on function public.update_supplier_receipt_latest_cost(uuid,uuid,numeric,numeric,text)
  to authenticated;

create function public.correct_shipped_receipt_source_with_prices(
  p_stock_order_id uuid, p_allocation_id uuid, p_quantity integer,
  p_supplier_id uuid, p_note_number text, p_document_date date,
  p_expected_updated_at timestamptz, p_reason text,
  p_destination_purchase_unit_price_cny numeric,
  p_destination_latest_cost_cny numeric
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  replacement_id uuid;
  correction_id uuid;
  original public.supplier_receipt_allocations;
  actor_id uuid := auth.uid();
begin
  if p_destination_purchase_unit_price_cny is null
    or p_destination_purchase_unit_price_cny < 0
    or p_destination_purchase_unit_price_cny > 999999999999.99
    or p_destination_purchase_unit_price_cny <> round(p_destination_purchase_unit_price_cny, 2)
    or p_destination_latest_cost_cny is null
    or p_destination_latest_cost_cny < 0
    or p_destination_latest_cost_cny > 999999999999.99
    or p_destination_latest_cost_cny <> round(p_destination_latest_cost_cny, 2) then
    raise exception '请填写目标供应商对应的有效最新成本价和采购价（CNY/件）';
  end if;
  -- Reuse the existing atomic source/quantity/finance guards. Any subsequent
  -- price update is part of this same transaction and therefore rolls back
  -- together if validation or the audit insert fails.
  result := public.correct_shipped_receipt_source(
    p_stock_order_id, p_allocation_id, p_quantity, p_supplier_id,
    p_note_number, p_document_date, p_expected_updated_at, p_reason);
  replacement_id := nullif(result->>'replacement_id', '')::uuid;
  correction_id := nullif(result->>'correction_id', '')::uuid;
  if replacement_id is null or correction_id is null then
    raise exception '来源更正未返回完整流水，操作已取消';
  end if;
  select * into original from public.supplier_receipt_allocations
    where id = p_allocation_id;
  if original.id is null then raise exception '原回货来源不存在，操作已取消'; end if;
  update public.supplier_receipt_allocations
    set warehouse_actual_unit_cost_cny = original.warehouse_actual_unit_cost_cny
    where id = correction_id;
  update public.supplier_receipt_allocations
    set purchase_unit_price_cny = p_destination_purchase_unit_price_cny,
        warehouse_actual_unit_cost_cny = p_destination_latest_cost_cny
    where id = replacement_id;
  insert into public.audit_logs(user_id, action, target_type, target_id, content)
  values (actor_id, 'SUPPLIER_RECEIPT_SOURCE_PRICES_SET', 'stock_order', p_stock_order_id,
    jsonb_build_object('source_allocation_id', p_allocation_id,
      'correction_id', correction_id, 'replacement_id', replacement_id,
      'destination_supplier_id', p_supplier_id,
      'destination_note_number', btrim(p_note_number), 'quantity', p_quantity,
      'destination_purchase_unit_price_cny', p_destination_purchase_unit_price_cny,
      'destination_latest_cost_cny', p_destination_latest_cost_cny));
  return result || jsonb_build_object(
    'destination_purchase_unit_price_cny', p_destination_purchase_unit_price_cny,
    'destination_latest_cost_cny', p_destination_latest_cost_cny);
end;
$$;
revoke all on function public.correct_shipped_receipt_source_with_prices(uuid,uuid,integer,uuid,text,date,timestamptz,text,numeric,numeric)
  from public, anon;
grant execute on function public.correct_shipped_receipt_source_with_prices(uuid,uuid,integer,uuid,text,date,timestamptz,text,numeric,numeric)
  to authenticated;

create function public.request_supplier_receipt_source_change_with_prices(
  p_request_id uuid, p_stock_order_id uuid, p_allocation_id uuid, p_quantity integer,
  p_supplier_id uuid, p_note_number text, p_document_date date,
  p_expected_updated_at timestamptz, p_reason text,
  p_destination_purchase_unit_price_cny numeric,
  p_destination_latest_cost_cny numeric
) returns public.supplier_receipt_source_change_requests
language plpgsql security definer set search_path = '' as $$
declare result public.supplier_receipt_source_change_requests; changed_rows integer;
begin
  if p_destination_purchase_unit_price_cny is null
    or p_destination_purchase_unit_price_cny < 0
    or p_destination_purchase_unit_price_cny > 999999999999.99
    or p_destination_purchase_unit_price_cny <> round(p_destination_purchase_unit_price_cny, 2)
    or p_destination_latest_cost_cny is null
    or p_destination_latest_cost_cny < 0
    or p_destination_latest_cost_cny > 999999999999.99
    or p_destination_latest_cost_cny <> round(p_destination_latest_cost_cny, 2) then
    raise exception '请填写目标供应商对应的有效最新成本价和采购价（CNY/件）';
  end if;
  result := public.request_supplier_receipt_source_change(
    p_request_id, p_stock_order_id, p_allocation_id, p_quantity,
    p_supplier_id, p_note_number, p_document_date, p_expected_updated_at, p_reason);
  update public.supplier_receipt_source_change_requests
    set destination_purchase_unit_price_cny = p_destination_purchase_unit_price_cny,
        destination_latest_cost_cny = p_destination_latest_cost_cny
    where id = result.id and status = 'PENDING'
      and destination_purchase_unit_price_cny is null
      and destination_latest_cost_cny is null
    returning * into result;
  get diagnostics changed_rows = row_count;
  if result.id is null then
    select * into result from public.supplier_receipt_source_change_requests
      where request_id = p_request_id;
    if result.id is null or result.destination_purchase_unit_price_cny is distinct from p_destination_purchase_unit_price_cny
      or result.destination_latest_cost_cny is distinct from p_destination_latest_cost_cny then
      raise exception '此更正申请已提交不同价格，请刷新后重新申请';
    end if;
  end if;
  if changed_rows > 0 then
    insert into public.audit_logs(user_id, action, target_type, target_id, content)
    values (auth.uid(), 'SUPPLIER_RECEIPT_SOURCE_PRICES_SUBMITTED', 'stock_order', p_stock_order_id,
      jsonb_build_object('request_id', result.id, 'quantity', p_quantity,
        'destination_supplier_id', p_supplier_id, 'destination_note_number', btrim(p_note_number),
        'destination_purchase_unit_price_cny', p_destination_purchase_unit_price_cny,
        'destination_latest_cost_cny', p_destination_latest_cost_cny));
  end if;
  return result;
end;
$$;
revoke all on function public.request_supplier_receipt_source_change_with_prices(uuid,uuid,uuid,integer,uuid,text,date,timestamptz,text,numeric,numeric)
  from public, anon;
grant execute on function public.request_supplier_receipt_source_change_with_prices(uuid,uuid,uuid,integer,uuid,text,date,timestamptz,text,numeric,numeric)
  to authenticated;

-- Finance approval must preserve the original source price on the negative
-- correction, but post the explicitly reviewed destination prices on the new
-- allocation. Fail closed if the deployed function shape differs.
do $$
declare
  definition text;
  old_correction text := E'insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,\n    product_snapshot,quantity,purchase_unit_price_cny,recorded_by,\n    correction_of,correction_reason)\n    values(source_note.id,item.id,original.product_snapshot,-result.quantity,\n      original.purchase_unit_price_cny,actor.id,original.id,';
  new_correction text := E'insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,\n    product_snapshot,quantity,purchase_unit_price_cny,warehouse_actual_unit_cost_cny,recorded_by,\n    correction_of,correction_reason)\n    values(source_note.id,item.id,original.product_snapshot,-result.quantity,\n      original.purchase_unit_price_cny,original.warehouse_actual_unit_cost_cny,actor.id,original.id,';
  old_destination text := E'insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,\n    product_snapshot,quantity,purchase_unit_price_cny,recorded_by)\n    values(destination_note.id,item.id,original.product_snapshot,result.quantity,\n      original.purchase_unit_price_cny,actor.id)\n    returning id into new_replacement_id;';
  new_destination text := E'insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,\n    product_snapshot,quantity,purchase_unit_price_cny,warehouse_actual_unit_cost_cny,recorded_by)\n    values(destination_note.id,item.id,original.product_snapshot,result.quantity,\n      coalesce(result.destination_purchase_unit_price_cny,original.purchase_unit_price_cny),\n      result.destination_latest_cost_cny,actor.id)\n    returning id into new_replacement_id;';
begin
  definition := pg_get_functiondef(
    'public.review_supplier_receipt_source_change(uuid,boolean,boolean,text)'::regprocedure);
  if strpos(definition, old_destination) = 0 or strpos(definition, old_correction) = 0
    or strpos(definition, 'current_user_has_business_permission(') = 0 then
    raise exception '财务回货来源更正函数已变化，未修改审核逻辑';
  end if;
  definition := replace(definition, old_correction, new_correction);
  execute replace(definition, old_destination, new_destination);
end;
$$;

commit;
