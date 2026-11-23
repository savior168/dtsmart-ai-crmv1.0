-- Keep the amendment UI and the database on the same line-level rules.
-- Reject requests that cannot safely be approved with the recorded physical
-- progress. Prices remain warehouse-reviewed; shipped rows stay immutable.
create or replace function public.validate_pi_amendment_line_physical_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_line public.sales_order_items;
  stock_line public.stock_order_items;
  candidate record;
  has_candidate boolean;
begin
  if new.status is distinct from 'PENDING' then return new; end if;

  for old_line in
    select * from public.sales_order_items
    where sales_order_id = new.sales_order_id
      and pi_amendment_cancelled_at is null
    order by line_number
  loop
    select * into stock_line
    from public.stock_order_items
    where stock_order_id = new.stock_order_id
      and line_number = old_line.line_number;
    if stock_line.id is null then
      raise exception 'PI第%项备货记录缺失，请刷新或联系管理员', old_line.line_number;
    end if;

    select * into candidate
    from jsonb_to_recordset(new.proposed_items) as x(
      id uuid, item_name text, brand text, model text, quality text,
      description text, description_en text, description_zh text, quality_en text,
      preparation_requirement text,
      internal_note text, quantity numeric, unit_price_cny numeric,
      estimated_unit_cost_cny numeric
    )
    where x.id = old_line.id;
    has_candidate := found;

    if not has_candidate then
      if stock_line.shipped_quantity > 0 then
        raise exception '第%项已有交货代数量，不允许删除', old_line.line_number;
      end if;
      if stock_line.received_quantity > 0 or stock_line.prepared_quantity > 0 then
        raise exception '第%项已有回货或理货数量，须先由仓库核对并处理实物后才能删除', old_line.line_number;
      end if;
      continue;
    end if;

    if candidate.quantity is null or candidate.quantity <= 0
      or candidate.quantity <> trunc(candidate.quantity) then
      raise exception '第%项变更数量必须为正整数', old_line.line_number;
    end if;

    if row(candidate.item_name, candidate.brand, candidate.model, candidate.quality,
        candidate.quality_en, candidate.description, candidate.description_en,
        candidate.description_zh, candidate.preparation_requirement,
        candidate.internal_note, candidate.quantity, candidate.unit_price_cny,
        candidate.estimated_unit_cost_cny)
      is distinct from
      row(old_line.item_name, old_line.brand, old_line.model, old_line.quality,
        old_line.quality_en, old_line.description, old_line.description_en,
        old_line.description_zh, old_line.preparation_requirement,
        old_line.internal_note, old_line.quantity, old_line.unit_price_cny,
        old_line.estimated_unit_cost_cny)
      and stock_line.shipped_quantity > 0 then
      raise exception '第%项已有交货代数量，不允许变更或删除', old_line.line_number;
    end if;

    if row(candidate.item_name, candidate.brand, candidate.model, candidate.quality, candidate.quality_en)
      is distinct from row(old_line.item_name, old_line.brand, old_line.model, old_line.quality, old_line.quality_en)
      and (stock_line.received_quantity > 0 or stock_line.prepared_quantity > 0) then
      raise exception '第%项已有回货，不能直接替换产品身份；请先由仓库处理实物', old_line.line_number;
    end if;

    if candidate.quantity < greatest(stock_line.received_quantity, stock_line.prepared_quantity) then
      raise exception '第%项变更后数量不能低于已回货/理货数量（至少%件）',
        old_line.line_number, greatest(stock_line.received_quantity, stock_line.prepared_quantity);
    end if;
  end loop;

  return new;
end;
$$;

revoke all on function public.validate_pi_amendment_line_physical_state() from public, anon, authenticated;
drop trigger if exists validate_pi_amendment_line_physical_state on public.pi_amendment_requests;
create trigger validate_pi_amendment_line_physical_state
before insert on public.pi_amendment_requests
for each row
execute function public.validate_pi_amendment_line_physical_state();
