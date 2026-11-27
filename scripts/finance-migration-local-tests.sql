\set ON_ERROR_STOP on
select set_config('test.actor_id','00000000-0000-0000-0000-000000000001',false);

do $$ begin
  if (select payment_shipment_control_required from public.sales_orders where id='10000000-0000-0000-0000-000000000001') then
    raise exception 'Historical PI must remain exempt';
  end if;
end $$;

select public.record_stock_shipment_quantities(
  '20000000-0000-0000-0000-000000000001',
  '[{"item_id":"30000000-0000-0000-0000-000000000001","quantity":1}]',now(),'test',0,0,0);

insert into public.sales_orders(id,status,currency,total_amount) values
  ('10000000-0000-0000-0000-000000000002','WAITING_STOCK','USD',100);
insert into public.stock_orders(id,sales_order_id) values
  ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002');
insert into public.stock_order_items(id,stock_order_id,line_number,quantity) values
  ('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002',1,10);
insert into public.sales_order_items(id,sales_order_id,line_number,unit_price) values
  ('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002',1,10);

do $$ begin
  if not (select payment_shipment_control_required from public.sales_orders where id='10000000-0000-0000-0000-000000000002') then
    raise exception 'New PI must be payment controlled';
  end if;
  begin
    insert into public.sales_orders(id,status,currency,total_amount,payment_shipment_control_required)
      values ('10000000-0000-0000-0000-000000000003','WAITING_STOCK','USD',100,false);
    raise exception 'New PI bypass insert unexpectedly passed';
  exception when others then
    if sqlerrm not like '%新建PI必须启用回款出货规则%' then raise; end if;
  end;
  begin
    update public.sales_orders set payment_shipment_control_required=false
      where id='10000000-0000-0000-0000-000000000002';
    raise exception 'Payment control was disabled on a new PI';
  exception when others then
    if sqlerrm not like '%按创建时间固定%' then raise; end if;
  end;
  begin
    perform public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000002',
      '[{"item_id":"30000000-0000-0000-0000-000000000002","quantity":1}]',now(),'test',0,0,0);
    raise exception 'No receipt shipment unexpectedly passed';
  exception when others then
    if sqlerrm not like '%尚无有效回款%' then raise; end if;
  end;
end $$;

insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,
  currency,amount,amount_cny,applied_order_amount,created_by) values
  ('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',
    'RECEIPT',current_date,'USD',40,280,40,'00000000-0000-0000-0000-000000000001');

select public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000002',
  '[{"item_id":"30000000-0000-0000-0000-000000000002","quantity":3}]',now(),'test',0,0,0);

do $$ begin
  begin
    perform public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000002',
      '[{"item_id":"30000000-0000-0000-0000-000000000002","quantity":2}]',now(),'test',0,0,0);
    raise exception 'Over-receipt shipment unexpectedly passed';
  exception when others then
    if sqlerrm not like '%超过PI有效回款%' then raise; end if;
  end;
end $$;

select public.set_pi_shipment_policy(false,(select updated_at from public.pi_shipment_policy where id));
do $$ begin
  begin
    perform public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000002',
      '[{"item_id":"30000000-0000-0000-0000-000000000002","quantity":1}]',now(),'test',0,0,0);
    raise exception 'Disabled partial shipment unexpectedly passed';
  exception when others then
    if sqlerrm not like '%部分到账交货代已关闭%' then raise; end if;
  end;
end $$;

insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,
  currency,amount,amount_cny,applied_order_amount,created_by) values
  ('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002',
    'RECEIPT',current_date,'USD',60,420,60,'00000000-0000-0000-0000-000000000001');
select public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000002',
  '[{"item_id":"30000000-0000-0000-0000-000000000002","quantity":7}]',now(),'test',0,0,0);

do $$ begin
  if (select shipped_quantity from public.stock_order_items where id='30000000-0000-0000-0000-000000000002') <> 10 then
    raise exception 'Full receipt final shipment failed';
  end if;
  if has_function_privilege('authenticated',
    'public.record_stock_shipment(uuid,uuid[],timestamptz,text,numeric,numeric,numeric)','execute') then
    raise exception 'Legacy shipment bypass remains executable';
  end if;
end $$;

select set_config('test.actor_id','00000000-0000-0000-0000-000000000002',false);
do $$ begin
  begin
    perform public.set_pi_shipment_policy(true,(select updated_at from public.pi_shipment_policy where id));
    raise exception 'Warehouse policy update unexpectedly passed';
  exception when others then
    if sqlerrm not like '%仅系统管理员%' then raise; end if;
  end;
end $$;
select set_config('test.actor_id','00000000-0000-0000-0000-000000000001',false);
select public.set_pi_shipment_policy(true,(select updated_at from public.pi_shipment_policy where id));
insert into public.sales_orders(id,status,currency,total_amount) values
  ('10000000-0000-0000-0000-000000000003','WAITING_STOCK','USD',100);
insert into public.stock_orders(id,sales_order_id) values
  ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000003');
insert into public.stock_order_items(id,stock_order_id,line_number,quantity) values
  ('30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000003',1,8);
insert into public.sales_order_items(id,sales_order_id,line_number,unit_price) values
  ('40000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000003',1,10);
insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,
  currency,amount,amount_cny,applied_order_amount,created_by) values
  ('50000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000003',
    'RECEIPT',current_date,'USD',80,560,80,'00000000-0000-0000-0000-000000000001');
do $$ begin
  begin
    perform public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000003',
      '[{"item_id":"30000000-0000-0000-0000-000000000003","quantity":8}]',now(),'test',0,0,0);
    raise exception 'Final shipment without PI fees unexpectedly passed';
  exception when others then
    if sqlerrm not like '%超过PI有效回款%' then raise; end if;
  end;
end $$;
select public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000003',
  '[{"item_id":"30000000-0000-0000-0000-000000000003","quantity":7}]',now(),'test',0,0,0);
insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,
  currency,amount,amount_cny,applied_order_amount,created_by) values
  ('50000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000003',
    'RECEIPT',current_date,'USD',20,140,20,'00000000-0000-0000-0000-000000000001');
select public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000003',
  '[{"item_id":"30000000-0000-0000-0000-000000000003","quantity":1}]',now(),'test',0,0,0);
insert into public.sales_orders(id,status,currency,total_amount) values
  ('10000000-0000-0000-0000-000000000004','WAITING_STOCK','USD',50);
insert into public.stock_orders(id,sales_order_id) values
  ('20000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000004');
insert into public.stock_order_items(id,stock_order_id,line_number,quantity) values
  ('30000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000004',1,5);
insert into public.sales_order_items(id,sales_order_id,line_number,unit_price) values
  ('40000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000004',1,10);
insert into public.pi_finance_entries(id,request_id,sales_order_id,entry_kind,entry_date,
  currency,amount,amount_cny,applied_order_amount,created_by) values
  ('60000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000005',
    '10000000-0000-0000-0000-000000000004','RECEIPT',current_date,'USD',50,350,50,
    '00000000-0000-0000-0000-000000000001');
insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,
  currency,amount,amount_cny,applied_order_amount,created_by,direction,reverses_entry_id,note) values
  ('50000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000004',
    'RECEIPT',current_date,'USD',50,350,50,'00000000-0000-0000-0000-000000000001',-1,
    '60000000-0000-0000-0000-000000000001','测试冲正');
do $$ begin
  begin
    perform public.record_stock_shipment_quantities('20000000-0000-0000-0000-000000000004',
      '[{"item_id":"30000000-0000-0000-0000-000000000004","quantity":1}]',now(),'test',0,0,0);
    raise exception 'Reversed receipt shipment unexpectedly passed';
  exception when others then
    if sqlerrm not like '%尚无有效回款%' then raise; end if;
  end;
  begin
    insert into public.pi_finance_entries(request_id,sales_order_id,entry_kind,entry_date,
      currency,amount,amount_cny,applied_order_amount,created_by) values
      ('50000000-0000-0000-0000-000000000007','10000000-0000-0000-0000-000000000004',
        'RECEIPT',current_date,'EUR',10,80,10,'00000000-0000-0000-0000-000000000001');
    raise exception 'Wrong-currency receipt unexpectedly passed';
  exception when others then
    if sqlerrm not like '%客户回款必须按PI币种%' then raise; end if;
  end;
end $$;
insert into public.pi_finance_cost_reviews(sales_order_id,snapshot_hash,reviewed_by)
values ('10000000-0000-0000-0000-000000000004',repeat('a',64),'00000000-0000-0000-0000-000000000001');
do $$ begin
  if not exists (select 1 from public.audit_logs where action='PI_FINANCE_COSTS_REVIEWED'
    and target_id='10000000-0000-0000-0000-000000000004') then
    raise exception 'Finance expense review audit missing';
  end if;
  if has_table_privilege('authenticated','public.pi_finance_cost_reviews','SELECT')
    or has_table_privilege('authenticated','public.pi_finance_cost_reviews','INSERT') then
    raise exception 'Finance expense reviews are exposed to authenticated table access';
  end if;
end $$;
select 'finance migration local acceptance passed' as result;
