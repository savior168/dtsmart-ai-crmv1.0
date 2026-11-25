-- Append inside the supplier-returns migration transaction and end with
-- ROLLBACK. Every business record below is newly created for this test.
do $$
declare
  warehouse_id uuid:=gen_random_uuid(); finance_id uuid:=gen_random_uuid();
  customer_id uuid:=gen_random_uuid(); quote_id uuid:=gen_random_uuid();
  sales_id uuid:=gen_random_uuid(); stock_id uuid:=gen_random_uuid();
  item_id uuid:=gen_random_uuid(); supplier_id uuid:=gen_random_uuid();
  second_supplier_id uuid:=gen_random_uuid();
  note_id uuid:=gen_random_uuid(); receipt_id uuid:=gen_random_uuid();
  test_account_payment_id uuid:=gen_random_uuid();
  return_id uuid; request_id uuid:=gen_random_uuid();
  test_suffix text:=replace(gen_random_uuid()::text,'-','');
  stock public.stock_orders; result public.supplier_returns;
  source_move jsonb;
  source_change public.supplier_receipt_source_change_requests;
  due_amount numeric; available integer; got_error boolean; paper_snapshot jsonb;
begin
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,
    raw_app_meta_data,raw_user_meta_data)
  values(warehouse_id,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
    'supplier-return-warehouse-'||test_suffix||'@example.invalid','',now(),'{}','{}'),
    (finance_id,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
    'supplier-return-finance-'||test_suffix||'@example.invalid','',now(),'{}','{}');
  insert into public.users(id,email,name,role,status)
    values(warehouse_id,'supplier-return-warehouse-'||test_suffix||'@example.invalid','退货回滚测试仓库员','WAREHOUSE','ACTIVE'),
      (finance_id,'supplier-return-finance-'||test_suffix||'@example.invalid','退货回滚测试财务员','FINANCE','ACTIVE')
    on conflict(id) do update set role=excluded.role,status=excluded.status;
  insert into public.customers(id,company_name,customer_name,owner_id,created_by)
    values(customer_id,'退货回滚测试客户-'||test_suffix,'退货回滚测试客户',warehouse_id,warehouse_id);
  insert into public.quotes(id,customer_id,created_by,owner_id,quote_number,pi_direct,
    fx_rate_cny_to_payment,subtotal_cny,shipping_cny,total_cny)
    values(quote_id,customer_id,warehouse_id,warehouse_id,'RT-Q-'||test_suffix,true,1,50,0,50);
  insert into public.sales_orders(id,order_number,quote_id,quote_number,customer_id,
    sales_user_id,customer_short_name,currency,confirmation_method,status)
    values(sales_id,'RT-O-'||test_suffix,quote_id,'RT-Q-'||test_suffix,customer_id,
      warehouse_id,'退货回滚测试客户','CNY','DIRECT_PI','RECEIVED');
  insert into public.stock_orders(id,quote_id,quote_number,stock_number,sales_user_id,
    customer_short_name,sales_order_id,order_number,status)
    values(stock_id,quote_id,'RT-Q-'||test_suffix,'RT-S-'||test_suffix,warehouse_id,
      '退货回滚测试客户',sales_id,'RT-O-'||test_suffix,'RECEIVED');
  insert into public.stock_order_items(id,stock_order_id,line_number,item_name,quantity,
    received_quantity,prepared_quantity,shipped_quantity,preparation_status)
    values(item_id,stock_id,1,'退货回滚测试产品',5,5,5,0,'READY_TO_SHIP');
  insert into public.suppliers(id,system_code,main_products,settlement_cycle,is_active,created_by)
    values(supplier_id,'RT'||upper(left(test_suffix,15)),'退货回滚测试产品','CASH',true,warehouse_id),
      (second_supplier_id,'RX'||upper(left(test_suffix,15)),'退货回滚测试产品','CASH',true,warehouse_id);
  insert into public.supplier_delivery_notes(id,supplier_id,note_number,document_date,
    paper_total_cny,created_by)
    values(note_id,supplier_id,'RT-N-'||test_suffix,current_date,50,warehouse_id);
  insert into public.supplier_receipt_allocations(id,delivery_note_id,stock_order_item_id,
    product_snapshot,quantity,purchase_unit_price_cny,recorded_by)
    values(receipt_id,note_id,item_id,'{"item_name":"退货回滚测试产品"}',5,10,warehouse_id);
  insert into public.supplier_account_payments(id,request_id,supplier_id,amount_cny,
    paid_on,payment_method,payment_reference,recorded_by)
    values(test_account_payment_id,gen_random_uuid(),supplier_id,50,current_date,
      'BANK','RT-P-'||test_suffix,finance_id);
  insert into public.supplier_account_payment_allocations(request_id,account_payment_id,
    delivery_note_id,amount_cny,recorded_by)
    values(gen_random_uuid(),test_account_payment_id,note_id,50,finance_id);
  paper_snapshot:=app_private.supplier_note_paper_snapshot(note_id);

  perform set_config('request.jwt.claim.sub',warehouse_id::text,true);
  result:=public.record_supplier_return(request_id,supplier_id,note_id,current_date,
    '测试质量问题退回供应商',jsonb_build_array(jsonb_build_object(
      'receipt_allocation_id',receipt_id,'quantity',2)));
  return_id:=result.id;
  set constraints supplier_return_handoff_notify immediate;
  if not exists(select 1 from public.system_notifications
      where entity_type='supplier_return' and entity_id=return_id
        and type='SUPPLIER_FINANCE_REVIEW'
        and content like '%2 件 / CNY 20.00%')
    or exists(select recipient_id from public.system_notifications
      where entity_type='supplier_return' and entity_id=return_id
        and type='SUPPLIER_FINANCE_REVIEW'
      group by recipient_id having count(*)<>1) then
    raise exception '退货通知须准确包含2件/CNY 20.00且每位财务收件人仅一条';
  end if;
  set constraints supplier_return_handoff_notify deferred;
  select * into stock from public.stock_orders where id=stock_id;
  if result.status<>'PENDING' or
    (select received_quantity from public.stock_order_items where id=item_id)<>3 or
    (select prepared_quantity from public.stock_order_items where id=item_id)<>3 or
    (select sum(amount_cny) from public.supplier_receipt_allocations where delivery_note_id=note_id)<>50
  then raise exception '待确认阶段实物数量或应付不正确'; end if;
  select (x->>'available_quantity')::integer into available
    from jsonb_array_elements(public.supplier_return_sources(supplier_id,note_id)) x limit 1;
  if available<>3 then raise exception '待确认可退数量不正确: %',available; end if;
  got_error:=false;
  begin
    perform public.record_supplier_return(request_id,supplier_id,note_id,current_date,
      '同提交号改数量应拒绝',jsonb_build_array(jsonb_build_object(
        'receipt_allocation_id',receipt_id,'quantity',1)));
  exception when others then got_error:=true; end;
  if not got_error then raise exception '重复提交编号篡改未拦截'; end if;
  got_error:=false;
  begin
    perform public.review_supplier_return(return_id,true,'仓库越权');
  exception when others then got_error:=true; end;
  if not got_error then raise exception '仓库越权确认货款未拦截'; end if;
  got_error:=false;
  begin
    perform public.record_supplier_return(gen_random_uuid(),supplier_id,note_id,current_date,
      '测试超量不允许',jsonb_build_array(jsonb_build_object(
        'receipt_allocation_id',receipt_id,'quantity',4)));
  exception when others then got_error:=true; end;
  if not got_error then raise exception '超量退货未拦截'; end if;

  perform set_config('request.jwt.claim.sub',finance_id::text,true);
  got_error:=false;
  begin
    perform public.record_supplier_return(gen_random_uuid(),supplier_id,note_id,current_date,
      '财务越权测试',jsonb_build_array(jsonb_build_object(
        'receipt_allocation_id',receipt_id,'quantity',1)));
  exception when others then got_error:=true; end;
  if not got_error then raise exception '财务越权登记未拦截'; end if;
  result:=public.review_supplier_return(return_id,true,'已核实退货抵扣');
  select sum(amount_cny) into due_amount from public.supplier_receipt_allocations
    where delivery_note_id=note_id;
  if result.status<>'CREDITED' or due_amount<>30 or
    (select received_quantity from public.stock_order_items where id=item_id)<>3 then
    raise exception '财务确认后实物与应付不一致'; end if;
  perform public.assert_supplier_account_note_not_overpaid(note_id);
  if public.supplier_note_return_credit_cny(note_id)<>20 then
    raise exception '已付款退货抵扣金额不正确'; end if;
  if paper_snapshot is distinct from app_private.supplier_note_paper_snapshot(note_id) then
    raise exception '退货抵扣不应改变原送货纸单核对快照'; end if;

  perform set_config('request.jwt.claim.sub',warehouse_id::text,true);
  result:=public.request_supplier_return_reversal(return_id,'来源录入错误需冲正');
  if result.status<>'REVERSAL_REQUESTED' then raise exception '冲正申请失败'; end if;
  perform set_config('request.jwt.claim.sub',finance_id::text,true);
  result:=public.approve_supplier_return_reversal(return_id,true,'核实同意冲正重登');
  if result.status<>'REVERSAL_APPROVED' then raise exception '冲正审批失败'; end if;
  result:=public.approve_supplier_return_reversal(return_id,false,'库存状态变化暂不执行');
  if result.status<>'CREDITED' or public.supplier_note_return_credit_cny(note_id)<>20 then
    raise exception '撤销冲正批准后账款状态不正确'; end if;
  perform set_config('request.jwt.claim.sub',warehouse_id::text,true);
  result:=public.request_supplier_return_reversal(return_id,'再次申请核实冲正');
  perform set_config('request.jwt.claim.sub',finance_id::text,true);
  result:=public.approve_supplier_return_reversal(return_id,true,'再次核实同意冲正');
  perform set_config('request.jwt.claim.sub',warehouse_id::text,true);
  result:=public.finalize_supplier_return_reversal(return_id);
  select sum(amount_cny) into due_amount from public.supplier_receipt_allocations
    where delivery_note_id=note_id;
  if result.status<>'REVERSED' or due_amount<>50 or
    (select received_quantity from public.stock_order_items where id=item_id)<>5 or
    (select prepared_quantity from public.stock_order_items where id=item_id)<>5 or
    public.supplier_note_return_credit_cny(note_id)<>0 then
    raise exception '冲正后实物数量或应付未恢复'; end if;
  perform public.assert_supplier_account_note_not_overpaid(note_id);
  result:=public.record_supplier_return(gen_random_uuid(),supplier_id,note_id,current_date,
    '第二笔待确认后撤回',jsonb_build_array(jsonb_build_object(
      'receipt_allocation_id',receipt_id,'quantity',1)));
  if (select received_quantity from public.stock_order_items where id=item_id)<>4 then
    raise exception '第二笔待确认数量不正确'; end if;
  result:=public.cancel_pending_supplier_return(result.id,'登记来源有误需要重填');
  if result.status<>'CANCELLED' or
    (select received_quantity from public.stock_order_items where id=item_id)<>5 or
    (select prepared_quantity from public.stock_order_items where id=item_id)<>5 or
    (select sum(amount_cny) from public.supplier_receipt_allocations where delivery_note_id=note_id)<>50 then
    raise exception '待确认退货撤回未原子恢复'; end if;
  result:=public.record_supplier_return(gen_random_uuid(),supplier_id,note_id,current_date,
    '第三笔待确认需更正',jsonb_build_array(jsonb_build_object(
      'receipt_allocation_id',receipt_id,'quantity',1)));
  return_id:=result.id;
  result:=public.replace_pending_supplier_return(return_id,gen_random_uuid(),note_id,current_date,
    '更正为实际退货两件',jsonb_build_array(jsonb_build_object(
      'receipt_allocation_id',receipt_id,'quantity',2)));
  if result.status<>'PENDING' or result.replaces_return_id<>return_id
    or (select status from public.supplier_returns where id=return_id)<>'CANCELLED'
    or (select received_quantity from public.stock_order_items where id=item_id)<>3
    or (select prepared_quantity from public.stock_order_items where id=item_id)<>3
    or (select sum(amount_cny) from public.supplier_receipt_allocations where delivery_note_id=note_id)<>50 then
    raise exception '待确认退货更正未原子替换'; end if;
  perform public.cancel_pending_supplier_return(result.id,'测试结束撤回更正记录');
  if (select received_quantity from public.stock_order_items where id=item_id)<>5
    or (select prepared_quantity from public.stock_order_items where id=item_id)<>5 then
    raise exception '更正后再次撤回未恢复实物'; end if;
  select * into stock from public.stock_orders where id=stock_id;
  source_change:=public.request_supplier_receipt_source_change(gen_random_uuid(),
    stock_id,receipt_id,1,second_supplier_id,'RT-OTHER-'||test_suffix,
    current_date,stock.updated_at,'原供应商送货单来源录错');
  if source_change.status<>'PENDING' then raise exception '已付款来源更正申请失败'; end if;
  if (public.request_supplier_receipt_source_change(gen_random_uuid(),
    stock_id,receipt_id,1,second_supplier_id,'RT-OTHER-'||test_suffix,
    current_date,stock.updated_at,'原供应商送货单来源录错')).id<>source_change.id then
    raise exception '重复提交同一来源更正不应新增申请'; end if;
  got_error:=false;
  begin
    perform public.request_supplier_receipt_source_change(gen_random_uuid(),
      stock_id,receipt_id,2,second_supplier_id,'RT-OTHER-'||test_suffix,
      current_date,stock.updated_at,'同一来源尝试改动数量');
  exception when others then got_error:=true; end;
  if not got_error then raise exception '同一来源并发不同更正未拦截'; end if;
  got_error:=false;
  begin
    perform public.review_supplier_receipt_source_change(source_change.id,true,true,'仓库越权审批');
  exception when others then got_error:=true; end;
  if not got_error then raise exception '仓库越权审批来源更正未拦截'; end if;
  perform set_config('request.jwt.claim.sub',finance_id::text,true);
  got_error:=false;
  begin
    perform public.review_supplier_receipt_source_change(source_change.id,true,false,'未确认影响');
  exception when others then got_error:=true; end;
  if not got_error then raise exception '财务未确认付款影响仍可审批'; end if;
  source_change:=public.review_supplier_receipt_source_change(source_change.id,true,true,
    '已核对原付款保留，差额待抵或待退');
  if source_change.status<>'APPLIED' or source_change.corrected_amount_cny<>10
    or (select sum(amount_cny) from public.supplier_receipt_allocations where delivery_note_id=note_id)<>40
    or (select sum(amount_cny) from public.supplier_receipt_allocations
      where delivery_note_id=source_change.destination_note_id)<>10
    or (select received_quantity from public.stock_order_items where id=item_id)<>5
    or (select prepared_quantity from public.stock_order_items where id=item_id)<>5
    or paper_snapshot is not distinct from app_private.supplier_note_paper_snapshot(note_id) then
    raise exception '已付款跨供应商来源更正未保持付款、货款和实物一致'; end if;
  select (x->>'balance_cny')::numeric into due_amount
    from jsonb_array_elements(public.supplier_account_balances(supplier_id)) x limit 1;
  if due_amount<>-10 then raise exception '原供应商多付款未形成待抵或待退余额'; end if;
  select (x->>'balance_cny')::numeric into due_amount
    from jsonb_array_elements(public.supplier_account_balances(second_supplier_id)) x limit 1;
  if due_amount<>10 then raise exception '正确供应商新增应付未入总账'; end if;
  perform public.assert_supplier_account_note_not_overpaid(note_id);
  got_error:=false;
  begin
    perform public.review_supplier_receipt_source_change(source_change.id,true,true,'重复审批');
  exception when others then got_error:=true; end;
  if not got_error then raise exception '已审批来源更正重复执行未拦截'; end if;
  perform set_config('request.jwt.claim.sub',finance_id::text,true);
  perform public.reverse_supplier_account_payment_allocation(
    (select a.id from public.supplier_account_payment_allocations a
      where a.account_payment_id=test_account_payment_id limit 1),'测试核对后撤销付款分配');
  update public.supplier_delivery_notes set paper_total_cny=null where id=note_id;
  perform set_config('request.jwt.claim.sub',warehouse_id::text,true);
  select * into stock from public.stock_orders where id=stock_id;
  source_move:=public.correct_shipped_receipt_source(stock_id,receipt_id,1,supplier_id,
    'RT-N-CORRECT-'||test_suffix,current_date,stock.updated_at,'理货后更正录错的来源');
  if source_move->>'replacement_id' is null
    or (select received_quantity from public.stock_order_items where id=item_id)<>5
    or (select prepared_quantity from public.stock_order_items where id=item_id)<>5 then
    raise exception '已理货来源更正不应修改实物进度'; end if;
  insert into public.supplier_payments(delivery_note_id,amount_cny,paid_on,
    payment_method,payment_reference,recorded_by)
    values(note_id,30,current_date,'BANK','RT-DIRECT-'||test_suffix,finance_id);
  select * into stock from public.stock_orders where id=stock_id;
  source_change:=public.request_supplier_receipt_source_change(gen_random_uuid(),
    stock_id,receipt_id,1,second_supplier_id,'RT-DIRECT-CORRECT-'||test_suffix,
    current_date,stock.updated_at,'直接付款后来源仍有一件录错');
  perform set_config('request.jwt.claim.sub',finance_id::text,true);
  source_change:=public.review_supplier_receipt_source_change(source_change.id,true,true,
    '已核实直接付款保留在原供应商');
  if source_change.status<>'APPLIED'
    or (select sum(amount_cny) from public.supplier_receipt_allocations where delivery_note_id=note_id)<>20
    or (select sum(amount_cny) from public.supplier_payments where delivery_note_id=note_id)<>30
    or (select received_quantity from public.stock_order_items where id=item_id)<>5
    or (select prepared_quantity from public.stock_order_items where id=item_id)<>5 then
    raise exception '直接付款来源更正未保持现金流水和实物一致'; end if;
  perform public.assert_supplier_account_note_not_overpaid(note_id);
  got_error:=false;
  begin
    insert into public.supplier_payments(delivery_note_id,amount_cny,paid_on,
      payment_method,payment_reference,recorded_by)
      values(note_id,100,current_date,'BANK','RT-OVERPAY-'||test_suffix,finance_id);
    perform public.assert_supplier_account_note_not_overpaid(note_id);
  exception when others then got_error:=true; end;
  if not got_error then raise exception '直接付款超额未被阻止'; end if;
  perform set_config('request.jwt.claim.sub',warehouse_id::text,true);
  select * into stock from public.stock_orders where id=stock_id;
  source_change:=public.request_supplier_receipt_source_change(gen_random_uuid(),
    stock_id,receipt_id,1,second_supplier_id,'RT-STALE-'||test_suffix,
    current_date,stock.updated_at,'核对并测试付款变更并发保护');
  perform set_config('request.jwt.claim.sub',finance_id::text,true);
  got_error:=false;
  begin
    insert into public.supplier_payments(delivery_note_id,amount_cny,paid_on,
      payment_method,payment_reference,recorded_by)
      values(note_id,1,current_date,'BANK','RT-CHANGED-'||test_suffix,finance_id);
    perform public.review_supplier_receipt_source_change(source_change.id,true,true,
      '付款变化后不能直接批准');
  exception when others then got_error:=true; end;
  if not got_error then raise exception '申请后付款变化仍可直接批准'; end if;
  source_change:=public.review_supplier_receipt_source_change(source_change.id,false,false,
    '付款数据变化，驳回重填');
  if source_change.status<>'REJECTED' then raise exception '财务驳回申请失败'; end if;
  raise notice 'SUPPLIER_RETURN_CLOSED_LOOP_OK';
end;
$$;
rollback;
select 'SUPPLIER_RETURN_CLOSED_LOOP_ROLLED_BACK' as result;
