begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- A partially handed-off line can still have units physically unreceived.
-- Permit only the receipt progress fields to move for the receipt RPC; product
-- identity, ordered/prepared/shipped quantities and all financial fields stay frozen.
create or replace function public.prevent_shipped_stock_line_amendment()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.shipped_quantity > 0 then
      raise exception '第%项已有交货代数量，不能删除产品记录', old.line_number;
    end if;
    if old.received_quantity > 0 or old.prepared_quantity > 0 then
      raise exception '第%项已有回货或理货记录，须先核对实物并冲正后才能删除', old.line_number;
    end if;
    return old;
  end if;
  if current_setting('app.pi_amendment_apply', true) = '1'
    and to_jsonb(new) - 'estimated_unit_cost_cny'
      = to_jsonb(old) - 'estimated_unit_cost_cny' then return new; end if;
  if current_setting('app.warehouse_actual_cost_apply', true) = '1'
    and to_jsonb(new) - 'warehouse_actual_unit_cost_cny'
      - 'warehouse_actual_cost_updated_at' - 'warehouse_actual_cost_updated_by'
      = to_jsonb(old) - 'warehouse_actual_unit_cost_cny'
      - 'warehouse_actual_cost_updated_at' - 'warehouse_actual_cost_updated_by' then return new; end if;
  if current_setting('app.stock_procurement_price_apply', true) = '1'
    and to_jsonb(new) - 'procurement_cost' - 'procurement_cost_confirmed' - 'warehouse_note'
      = to_jsonb(old) - 'procurement_cost' - 'procurement_cost_confirmed' - 'warehouse_note' then return new; end if;
  if old.shipped_quantity > 0
    and current_setting('app.supplier_receipt_apply', true) = '1'
    and new.quantity = old.quantity
    and new.prepared_quantity = old.prepared_quantity
    and new.shipped_quantity = old.shipped_quantity
    and new.received_quantity >= old.received_quantity
    and new.received_quantity <= new.quantity
    and new.received_quantity >= new.prepared_quantity
    and (new.received_quantity > old.received_quantity
      or new.preparation_status is distinct from old.preparation_status
      or new.warehouse_supplier_code is distinct from old.warehouse_supplier_code)
    and to_jsonb(new) - array['received_quantity', 'preparation_status', 'warehouse_supplier_code']
      = to_jsonb(old) - array['received_quantity', 'preparation_status', 'warehouse_supplier_code']
  then return new; end if;
  if old.shipped_quantity > 0 and to_jsonb(new) is distinct from to_jsonb(old) then
    raise exception '第%项已有交货代数量，不能变更已发货产品记录', old.line_number;
  end if;
  if current_setting('app.pi_amendment_apply', true) = '1'
    and old.shipped_quantity = 0 and new.quantity >= old.received_quantity
    and new.quantity >= old.prepared_quantity then return new; end if;
  if old.received_quantity > 0 and (
    new.quantity is distinct from old.quantity
    or new.item_name is distinct from old.item_name
    or new.brand is distinct from old.brand
    or new.model is distinct from old.model
    or new.quality is distinct from old.quality
    or new.description is distinct from old.description
    or new.product_type_snapshot is distinct from old.product_type_snapshot
    or new.estimated_unit_cost_cny is distinct from old.estimated_unit_cost_cny
  ) then
    raise exception '第%项已有实物回货，须先由仓库核对并冲正或重新分配，才能生效PI产品变更', old.line_number;
  end if;
  return new;
end;
$$;

-- Keep historical shipment protection and quantity upper-bound checks intact.
-- Receipt source prices belong to the supplier/document allocation ledger, not
-- the already-shipped PI line's single legacy procurement-cost field.
do $$
declare
  definition text;
  old_price text;
  new_price text;
  old_progress text;
  new_progress text;
begin
  definition := pg_get_functiondef(
    'public.record_supplier_receipt(uuid,uuid,uuid,text,date,integer,numeric,timestamptz,text,numeric)'::regprocedure
  );
  if position('item.shipped_quantity >= item.quantity' in definition) = 0
    or position('item.received_quantity + p_quantity > item.quantity' in definition) = 0 then
    raise exception '单项回货函数的已交货保护或数量上限版本不匹配，未修改';
  end if;
  old_price := E'  update public.stock_order_items set procurement_cost = p_purchase_unit_price_cny,\n    procurement_cost_confirmed = true where id = item.id;';
  new_price := E'  if item.shipped_quantity = 0 then\n    update public.stock_order_items set procurement_cost = p_purchase_unit_price_cny,\n      procurement_cost_confirmed = true where id = item.id;\n  end if;';
  old_progress := E'  updated := public.record_stock_progress(target.id, ''RECEIVE'',\n    jsonb_build_array(jsonb_build_object(''item_id'', item.id,\n      ''quantity'', item.received_quantity + p_quantity,\n      ''supplier_code'', supplier.system_code)), p_expected_updated_at, p_note);';
  new_progress := E'  perform set_config(''app.supplier_receipt_apply'', ''1'', true);\n' || old_progress
    || E'\n  perform set_config(''app.supplier_receipt_apply'', ''0'', true);';
  if (length(definition) - length(replace(definition, old_price, ''))) / length(old_price) <> 1
    or (length(definition) - length(replace(definition, old_progress, ''))) / length(old_progress) <> 1 then
    raise exception '单项回货函数结构与预期不符，未修改';
  end if;
  definition := replace(definition, old_price, new_price);
  definition := replace(definition, old_progress, new_progress);
  execute definition;

  definition := pg_get_functiondef(
    'public.record_supplier_receipts_batch(uuid,jsonb,timestamptz,text)'::regprocedure
  );
  if position('item.shipped_quantity >= item.quantity' in definition) = 0
    or position('item.received_quantity + line.quantity > item.quantity' in definition) = 0 then
    raise exception '批量回货函数的已交货保护或数量上限版本不匹配，未修改';
  end if;
  old_price := E'    update public.stock_order_items set procurement_cost = line.purchase_unit_price_cny,\n      procurement_cost_confirmed = true where id = item.id;';
  new_price := E'    if item.shipped_quantity = 0 then\n      update public.stock_order_items set procurement_cost = line.purchase_unit_price_cny,\n        procurement_cost_confirmed = true where id = item.id;\n    end if;';
  old_progress := $snippet$  result := public.record_stock_progress(p_stock_order_id, 'RECEIVE', progress_changes,
    p_expected_updated_at, nullif(btrim(coalesce(p_note,'')), ''));$snippet$;
  new_progress := E'  perform set_config(''app.supplier_receipt_apply'', ''1'', true);\n' || old_progress
    || E'\n  perform set_config(''app.supplier_receipt_apply'', ''0'', true);';
  if (length(definition) - length(replace(definition, old_price, ''))) / length(old_price) <> 1
    or (length(definition) - length(replace(definition, old_progress, ''))) / length(old_progress) <> 1 then
    raise exception '批量回货函数结构与预期不符，未修改';
  end if;
  definition := replace(definition, old_price, new_price);
  definition := replace(definition, old_progress, new_progress);
  execute definition;
end;
$$;

commit;
