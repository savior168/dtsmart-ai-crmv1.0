-- Only a cancelled PI with no physical or financial activity may be purged.
-- Storage objects are removed through the Storage API after the transaction;
-- the queue makes an interrupted cleanup retryable.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.pi_cancelled_purge_storage_queue (
  id bigint generated always as identity primary key,
  storage_path text not null unique,
  created_at timestamptz not null default now()
);
alter table public.pi_cancelled_purge_storage_queue enable row level security;
revoke all on public.pi_cancelled_purge_storage_queue from public, anon, authenticated;
grant select, delete on public.pi_cancelled_purge_storage_queue to service_role;

create function public.cancelled_pi_purge_eligible(p_order_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  target public.sales_orders;
  stock public.stock_orders;
begin
  select * into target from public.sales_orders where id = p_order_id;
  if target.id is null or target.confirmation_method is distinct from 'DIRECT_PI'
    or target.status is distinct from 'CANCELLED' then return false; end if;
  if (select count(*) from public.stock_orders where sales_order_id = target.id) > 1 then return false; end if;
  select * into stock from public.stock_orders where sales_order_id = target.id;
  if stock.id is not null and stock.status is distinct from 'CANCELLED' then return false; end if;
  if exists (select 1 from public.sales_orders where quote_id = target.quote_id and id <> target.id)
    or exists (select 1 from public.stock_orders where quote_id = target.quote_id and sales_order_id <> target.id)
    or exists (select 1 from public.quotes where supersedes_quote_id = target.quote_id)
    or exists (select 1 from public.pi_import_drafts where converted_order_id = target.id)
    or exists (select 1 from public.pi_amendment_requests where sales_order_id = target.id)
    or exists (select 1 from public.pi_finance_entries where sales_order_id = target.id)
    or exists (select 1 from public.pi_finance_cost_reviews where sales_order_id = target.id)
    or exists (select 1 from public.pi_finance_commission_adjustments where sales_order_id = target.id)
    or exists (select 1 from public.pi_finance_settlement_months where sales_order_id = target.id)
    or exists (select 1 from public.pi_seller_cost_reviews where sales_order_id = target.id)
    or exists (select 1 from public.stock_order_items where stock_order_id = stock.id
      and (coalesce(received_quantity, 0) <> 0 or coalesce(prepared_quantity, 0) <> 0
        or coalesce(shipped_quantity, 0) <> 0 or coalesce(procurement_cost_confirmed, false)))
    or exists (select 1 from public.supplier_receipt_allocations a join public.stock_order_items i on i.id = a.stock_order_item_id where i.stock_order_id = stock.id)
    or exists (select 1 from public.supplier_receipt_legacy_baselines a join public.stock_order_items i on i.id = a.stock_order_item_id where i.stock_order_id = stock.id)
    or exists (select 1 from public.supplier_return_lines a join public.stock_order_items i on i.id = a.stock_order_item_id where i.stock_order_id = stock.id)
    or exists (select 1 from public.supplier_receipt_source_change_requests where stock_order_id = stock.id)
    or exists (select 1 from public.stock_order_shipments where stock_order_id = stock.id)
    or exists (select 1 from public.stock_order_expense_entries where stock_order_id = stock.id)
    or exists (select 1 from public.stock_order_expense_batches where stock_order_id = stock.id)
    or exists (select 1 from public.stock_order_expense_entry_corrections where stock_order_id = stock.id)
    or exists (select 1 from public.stock_order_shipment_expense_corrections where stock_order_id = stock.id)
    or exists (select 1 from public.stock_order_expenses where stock_order_id = stock.id
      and (coalesce(packaging_cost_cny, 0) <> 0 or coalesce(shipping_expenses_cny, 0) <> 0
        or coalesce(procurement_expenses_cny, 0) <> 0))
    or exists (select 1 from public.stock_order_events where stock_order_id = stock.id
      and (coalesce(from_status, '') not in ('', 'DRAFT', 'WAITING', 'CANCELLED')
        or to_status not in ('DRAFT', 'WAITING', 'CANCELLED')))
    or exists (select 1 from public.attachments where (sales_order_id = target.id or stock_order_id = stock.id or quote_id = target.quote_id)
      and (kind is null or kind not in ('PI_ORDER_REQUIREMENT', 'PI_LINE_REQUIREMENT')))
    or exists (select 1 from public.attachments a join public.sales_order_items i on i.id = a.sales_order_item_id
      where i.sales_order_id = target.id and a.sales_order_id is distinct from target.id
        and a.stock_order_id is distinct from stock.id and a.quote_id is distinct from target.quote_id)
    or exists (select 1 from public.attachments a join public.attachments other on other.storage_path = a.storage_path
      where (a.sales_order_id = target.id or a.stock_order_id = stock.id or a.quote_id = target.quote_id)
        and other.id <> a.id and other.sales_order_id is distinct from target.id
        and other.stock_order_id is distinct from stock.id and other.quote_id is distinct from target.quote_id)
  then return false; end if;
  return true;
end $$;
revoke all on function public.cancelled_pi_purge_eligible(uuid) from public, anon, authenticated;
grant execute on function public.cancelled_pi_purge_eligible(uuid) to service_role;

create function public.delete_cancelled_pi_v2(p_order_id uuid, p_expected_revision integer, p_expected_mode text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor public.users;
  target public.sales_orders;
  stock public.stock_orders;
begin
  select * into actor from public.users where id = auth.uid() and status = 'ACTIVE';
  if actor.id is null or not public.current_user_has_business_permission('orders.delete_cancelled') then
    raise exception '没有删除已取消PI的权限';
  end if;
  select * into target from public.sales_orders where id = p_order_id for update;
  if target.id is null then raise exception 'PI不存在或已永久删除'; end if;
  if not public.current_user_has_business_permission('orders.data_all')
    and coalesce(target.prepared_by, target.sales_user_id) is distinct from actor.id then
    raise exception '只能删除本人可操作范围的PI';
  end if;
  if target.confirmation_method <> 'DIRECT_PI' or target.status <> 'CANCELLED' then
    raise exception '仅已取消的PI可执行此操作';
  end if;
  if target.pi_revision is distinct from p_expected_revision then raise exception 'PI已更新，请刷新后重试'; end if;
  select * into stock from public.stock_orders where sales_order_id = target.id for update;
  if p_expected_mode not in ('PURGED', 'ARCHIVED') then raise exception '删除方式无效，请刷新后重试'; end if;
  if public.cancelled_pi_purge_eligible(target.id) then
    if p_expected_mode <> 'PURGED' then raise exception '删除资格已变化，请刷新后重试'; end if;
    insert into public.pi_cancelled_purge_storage_queue(storage_path)
      select distinct storage_path from public.attachments
      where sales_order_id = target.id or stock_order_id = stock.id or quote_id = target.quote_id
      on conflict (storage_path) do nothing;
    delete from public.attachments where sales_order_id = target.id or stock_order_id = stock.id or quote_id = target.quote_id;
    delete from public.stock_order_events where stock_order_id = stock.id;
    delete from public.stock_order_expenses where stock_order_id = stock.id;
    delete from public.stock_order_items where stock_order_id = stock.id;
    delete from public.stock_orders where id = stock.id;
    delete from public.sales_order_items where sales_order_id = target.id;
    delete from public.sales_orders where id = target.id;
    delete from public.quote_items where quote_id = target.quote_id;
    delete from public.quotes where id = target.quote_id and pi_direct = true;
    insert into public.audit_logs(user_id, action, target_type, target_id, content)
      values (actor.id, 'PI_CANCELLED_PURGE', 'sales_order', target.id,
        jsonb_build_object('order_number', target.order_number, 'warehouse_reference_number', target.warehouse_reference_number,
          'stock_number', stock.stock_number, 'revision', target.pi_revision));
    return 'PURGED';
  end if;
  if p_expected_mode <> 'ARCHIVED' or target.deleted_at is not null then
    raise exception '删除资格已变化，请刷新后重试';
  end if;
  if target.deleted_at is null then
    update public.sales_orders set deleted_at = now() where id = target.id;
    insert into public.audit_logs(user_id, action, target_type, target_id, content)
      values (actor.id, 'PI_CANCELLED_DELETE', 'sales_order', target.id,
        jsonb_build_object('order_number', target.order_number, 'revision', target.pi_revision,
          'stock_history_retained', true));
  end if;
  return 'ARCHIVED';
end $$;
revoke all on function public.delete_cancelled_pi_v2(uuid, integer, text) from public, anon;
grant execute on function public.delete_cancelled_pi_v2(uuid, integer, text) to authenticated;
commit;
