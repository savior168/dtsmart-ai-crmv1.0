\set ON_ERROR_STOP on
begin;

-- Disposable local database only. Roll back every inserted user and PI.
insert into auth.users(id,email) values
  ('88888888-8888-4888-8888-888888888881','pi-release-finance@test.invalid'),
  ('88888888-8888-4888-8888-888888888882','pi-release-warehouse@test.invalid');
update public.users set role='FINANCE',status='ACTIVE' where id='88888888-8888-4888-8888-888888888881';
update public.users set role='WAREHOUSE',status='ACTIVE' where id='88888888-8888-4888-8888-888888888882';
insert into public.customers(id,company_name) values ('99999999-9999-4999-8999-999999999991','Isolated PI release test');
insert into public.quotes(id,customer_id,created_by,quote_number,owner_id)
values ('99999999-9999-4999-8999-999999999992','99999999-9999-4999-8999-999999999991',
  '11111111-1111-4111-8111-111111111111','TEST-QUOTE-RELEASE','11111111-1111-4111-8111-111111111111');
insert into public.sales_orders(id,order_number,quote_id,quote_number,customer_id,sales_user_id,
  customer_short_name,currency,total_amount,total_cny,status,created_at,payment_shipment_control_required)
values ('99999999-9999-4999-8999-999999999993','TEST-PI-RELEASE',
  '99999999-9999-4999-8999-999999999992','TEST-QUOTE-RELEASE',
  '99999999-9999-4999-8999-999999999991','11111111-1111-4111-8111-111111111111',
  'Isolated PI release test','CNY',100,100,'CONFIRMED',clock_timestamp(),true);
insert into public.stock_orders(id,quote_id,quote_number,stock_number,sales_user_id,
  customer_short_name,sales_order_id,order_number,status)
values ('99999999-9999-4999-8999-999999999994','99999999-9999-4999-8999-999999999992',
  'TEST-QUOTE-RELEASE','TEST-STOCK-RELEASE','11111111-1111-4111-8111-111111111111',
  'Isolated PI release test','99999999-9999-4999-8999-999999999993','TEST-PI-RELEASE','READY_TO_SHIP');
insert into public.sales_order_items(id,sales_order_id,line_number,item_name,quantity,unit_price)
values ('99999999-9999-4999-8999-999999999995','99999999-9999-4999-8999-999999999993',1,'Test product',10,10);
insert into public.stock_order_items(id,stock_order_id,line_number,item_name,quantity,received_quantity,prepared_quantity,
  shipped_quantity,warehouse_supplier_code,procurement_cost_confirmed,procurement_cost)
values ('99999999-9999-4999-8999-999999999996','99999999-9999-4999-8999-999999999994',1,'Test product',10,10,10,
  0,'TEST',true,5);

select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888881',true);
do $$
begin
  if not public.current_user_has_business_permission('finance.shipment_release.manage') then
    raise exception 'Finance role must have default release permission';
  end if;
  begin
    perform public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
      'FX_DIFFERENCE','No receipt must fail',null);
    raise exception 'Zero receipt was incorrectly released';
  exception when others then
    if sqlerrm not like '%仅有效部分回款%' then raise; end if;
  end;
end $$;

insert into public.pi_payment_accounts(id,label,currency,instructions,active)
values ('99999999-9999-4999-8999-999999999998','Isolated CNY account','CNY','Isolated local test',true);
insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,currency,
  amount,amount_cny,applied_order_amount,payment_account_id,created_by)
values ('99999999-9999-4999-8999-999999999997','99999999-9999-4999-8999-999999999993',
  'RECEIPT',current_date,'CNY',20,20,20,'99999999-9999-4999-8999-999999999998',
  '88888888-8888-4888-8888-888888888881');
update public.pi_shipment_policy set allow_partial_paid_handoff=false where id=true;

select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888882',true);
do $$
begin
  begin
    perform public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
      'OTHER','Warehouse must not confirm this release',null);
    raise exception 'Warehouse was incorrectly allowed to confirm';
  exception when others then
    if sqlerrm not like '%无确认财务例外放行权限%' then raise; end if;
  end;
  begin
    perform public.record_stock_shipment_quantities('99999999-9999-4999-8999-999999999994',
      '[{"item_id":"99999999-9999-4999-8999-999999999996","quantity":5}]'::jsonb,
      (select updated_at from public.stock_orders where id='99999999-9999-4999-8999-999999999994'),
      'Isolated carrier handoff',0,0,0);
    raise exception 'Partial shipment was incorrectly allowed while policy was closed';
  exception when others then
    if sqlerrm not like '%部分到账交货代已关闭%' then raise; end if;
  end;
end $$;
select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888881',true);

do $$
declare release_row public.pi_shipment_releases;
begin
  if public.pi_shipment_release_is_valid('99999999-9999-4999-8999-999999999993') then
    raise exception 'Unconfirmed PI was released';
  end if;
  release_row := public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
    'OUTSTANDING_BALANCE','Customer balance confirmed for later collection', 'TEST-RECEIPT-1');
  if release_row.status <> 'CONFIRMED' or not public.pi_shipment_release_is_valid(release_row.sales_order_id) then
    raise exception 'Finance confirmation did not release the PI';
  end if;
  if not exists (select 1 from public.system_notifications
      where recipient_id='88888888-8888-4888-8888-888888888882'
        and type='PI_SHIPMENT_RELEASE_CHANGED' and title='财务已放行交货代'
        and href='/stock-orders/99999999-9999-4999-8999-999999999994') then
    raise exception 'Warehouse was not notified of finance release';
  end if;
  perform public.revoke_pi_shipment_release(release_row.id,'Customer requested a hold');
  if public.pi_shipment_release_is_valid(release_row.sales_order_id) then
    raise exception 'Revoked release remained valid';
  end if;
  if not exists (select 1 from public.system_notifications
      where recipient_id='88888888-8888-4888-8888-888888888882'
        and type='PI_SHIPMENT_RELEASE_CHANGED' and title='财务已撤销交货代放行') then
    raise exception 'Warehouse was not notified of finance revocation';
  end if;
  release_row := public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
    'ROUNDING','Confirmed bank rounding difference',null);
  insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,currency,
    amount,amount_cny,applied_order_amount,payment_account_id,created_by)
  values ('99999999-9999-4999-8999-999999999999',release_row.sales_order_id,
    'RECEIPT',current_date,'CNY',10,10,10,'99999999-9999-4999-8999-999999999998',
    '88888888-8888-4888-8888-888888888881');
  if public.pi_shipment_release_is_valid(release_row.sales_order_id) then
    raise exception 'New receipt did not invalidate release';
  end if;
  release_row := public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
    'OTHER','Rechecked new partial receipt and remaining balance',null);
  update public.pi_shipment_releases set expires_at=clock_timestamp()-interval '1 second' where id=release_row.id;
  if public.pi_shipment_release_is_valid(release_row.sales_order_id) then
    raise exception 'Expired release remained valid';
  end if;
  release_row := public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
    'OTHER','Rechecked after previous release expired',null);
  update public.sales_orders set pi_revision=pi_revision+1 where id=release_row.sales_order_id;
  if public.pi_shipment_release_is_valid(release_row.sales_order_id) then
    raise exception 'PI revision did not invalidate release';
  end if;
  release_row := public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
    'OTHER','Rechecked after PI revision',null);
  perform set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888882',true);
  perform public.record_stock_shipment_quantities('99999999-9999-4999-8999-999999999994',
    '[{"item_id":"99999999-9999-4999-8999-999999999996","quantity":10}]'::jsonb,
    (select updated_at from public.stock_orders where id='99999999-9999-4999-8999-999999999994'),
    'Isolated carrier handoff',0,0,0);
  if not public.pi_shipment_release_is_valid(release_row.sales_order_id) then
    raise exception 'Handoff invalidated the release before PI or receipt changed';
  end if;
  perform set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888881',true);
  perform public.revoke_pi_shipment_release(release_row.id,'Shipment already completed');
  begin
    perform public.confirm_pi_shipment_release('99999999-9999-4999-8999-999999999993',
      'OTHER','Already shipped must not be released again',null);
    raise exception 'Fully shipped PI was incorrectly released';
  exception when others then
    if sqlerrm not like '%已全部交货代%' then raise; end if;
  end;
end $$;

rollback;
