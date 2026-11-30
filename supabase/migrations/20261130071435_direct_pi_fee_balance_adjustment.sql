-- A confirmed PI's customer-facing charges may be corrected without touching
-- warehouse quantities or the immutable finance receipt/expense ledger.
begin;

create function public.adjust_direct_pi_fees(
  p_order_id uuid, p_expected_revision integer,
  p_shipping_amount numeric, p_balance_amount numeric, p_other_amount numeric,
  p_discount_amount numeric, p_paypal_rate numeric, p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor public.users;
  target public.sales_orders;
  v_base numeric;
  v_total numeric;
  v_paid numeric;
  v_shipping_cny numeric;
  v_balance_cny numeric;
  v_other_cny numeric;
  v_discount_cny numeric;
  v_base_cny numeric;
  v_fee_cny numeric;
  v_fee_payment numeric;
  v_total_cny numeric;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  select * into target from public.sales_orders where id=p_order_id for update;
  if actor.id is null or target.id is null
    or actor.role not in ('SALES','SUPERVISOR','ORDER_CLERK','ADMIN')
    or (actor.role<>'ADMIN' and coalesce(target.prepared_by,target.sales_user_id) is distinct from actor.id)
    or not public.current_user_has_business_permission('orders.edit')
    or target.confirmation_method<>'DIRECT_PI' then
    raise exception '只有此PI创建人可调整客户费用';
  end if;
  if target.pi_revision is distinct from p_expected_revision
    or target.status in ('DRAFT','CANCELLED') then
    raise exception 'PI版本或状态已变化，请刷新后核对';
  end if;
  if exists(select 1 from public.pi_amendment_requests
      where sales_order_id=p_order_id and status='PENDING') then
    raise exception '已有待确认的产品变更，请先处理后再调整费用';
  end if;
  if target.fx_rate_cny_to_payment is null or target.fx_rate_cny_to_payment<=0
    or p_shipping_amount is null or p_balance_amount is null or p_other_amount is null or p_discount_amount is null
    or p_paypal_rate is null
    or p_shipping_amount<0 or p_balance_amount<0 or p_other_amount<0 or p_discount_amount<0
    or greatest(p_shipping_amount,p_balance_amount,p_other_amount,p_discount_amount)>999999999999.99
    or p_paypal_rate<0 or p_paypal_rate>100
    or p_shipping_amount<>round(p_shipping_amount,2)
    or p_balance_amount<>round(p_balance_amount,2)
    or p_other_amount<>round(p_other_amount,2)
    or p_discount_amount<>round(p_discount_amount,2)
    or p_paypal_rate<>round(p_paypal_rate,4)
    or char_length(btrim(coalesce(p_reason,''))) not between 2 and 500 then
    raise exception '请核对费用、费率和2至500字的调整原因';
  end if;
  if target.payment_method is distinct from 'PayPal' and p_paypal_rate<>0 then
    raise exception '非PayPal订单不能收取PayPal手续费';
  end if;
  if p_shipping_amount=target.shipping_cost
    and p_balance_amount=coalesce(target.last_balance_amount,0)
    and p_other_amount=coalesce(target.other_charge_amount,0)
    and p_discount_amount=coalesce(target.discount_amount,0)
    and p_paypal_rate=coalesce(target.paypal_fee_percent,0) then
    raise exception '费用未变化，无需提交';
  end if;
  v_base:=target.subtotal+p_shipping_amount
    +p_balance_amount+p_other_amount-p_discount_amount;
  if v_base<0 then raise exception '折扣超过客户应付金额'; end if;
  v_fee_payment:=round(v_base*p_paypal_rate/100,2);
  v_total:=v_base+v_fee_payment;
  select coalesce(sum(direction*applied_order_amount),0) into v_paid
    from public.pi_finance_entries
    where sales_order_id=p_order_id and entry_kind='RECEIPT';
  if v_total+0.00001<v_paid then
    raise exception '调整后应付额低于已登记实收，请先由财务处理多收款';
  end if;
  -- An unchanged payment-currency amount may have been entered in CNY originally.
  -- Preserve its exact CNY value and source instead of silently reconverting it.
  v_shipping_cny:=case when p_shipping_amount=target.shipping_cost
    then target.shipping_cny else round(p_shipping_amount/target.fx_rate_cny_to_payment,2) end;
  v_balance_cny:=case when p_balance_amount=coalesce(target.last_balance_amount,0)
    then coalesce(target.last_balance_cny,0) else round(p_balance_amount/target.fx_rate_cny_to_payment,2) end;
  v_other_cny:=case when p_other_amount=coalesce(target.other_charge_amount,0)
    then target.other_charge_cny else round(p_other_amount/target.fx_rate_cny_to_payment,2) end;
  v_discount_cny:=case when p_discount_amount=coalesce(target.discount_amount,0)
    then target.discount_cny else round(p_discount_amount/target.fx_rate_cny_to_payment,2) end;
  v_base_cny:=target.subtotal_cny+v_shipping_cny
    +v_balance_cny+v_other_cny-v_discount_cny;
  if v_base_cny<0 then raise exception '折扣超过人民币应付金额'; end if;
  v_fee_cny:=round(v_base_cny*p_paypal_rate/100,2);
  v_total_cny:=v_base_cny+v_fee_cny;
  update public.sales_orders set
    shipping_cost=p_shipping_amount,shipping_cny=v_shipping_cny,
    last_balance_amount=p_balance_amount,last_balance_cny=v_balance_cny,
    last_balance_source=case when p_balance_amount=coalesce(target.last_balance_amount,0)
      then target.last_balance_source else 'PAYMENT' end,
    other_charge_amount=p_other_amount,other_charge_cny=v_other_cny,
    other_charge_source=case when p_other_amount=coalesce(target.other_charge_amount,0)
      then target.other_charge_source else 'PAYMENT' end,
    discount_amount=p_discount_amount,discount_cny=v_discount_cny,
    discount_source=case when p_discount_amount=coalesce(target.discount_amount,0)
      then target.discount_source else 'PAYMENT' end,
    paypal_fee_percent=p_paypal_rate,paypal_fee_amount=v_fee_payment,
    paypal_fee_cny=v_fee_cny,total_amount=v_total,total_cny=v_total_cny,
    pi_revision=pi_revision+1,updated_at=now()
    where id=p_order_id;
  update public.quotes set
    shipping_cost=p_shipping_amount,shipping_cny=v_shipping_cny,
    last_balance_amount=p_balance_amount,last_balance_cny=v_balance_cny,
    last_balance_source=case when p_balance_amount=coalesce(target.last_balance_amount,0)
      then target.last_balance_source else 'PAYMENT' end,
    other_charge_amount=p_other_amount,other_charge_cny=v_other_cny,
    other_charge_source=case when p_other_amount=coalesce(target.other_charge_amount,0)
      then target.other_charge_source else 'PAYMENT' end,
    discount_amount=p_discount_amount,discount_cny=v_discount_cny,
    discount_source=case when p_discount_amount=coalesce(target.discount_amount,0)
      then target.discount_source else 'PAYMENT' end,
    paypal_fee_percent=p_paypal_rate,paypal_fee_amount=v_fee_payment,
    paypal_fee_cny=v_fee_cny,total_amount=v_total,total_cny=v_total_cny,
    amount=v_total,version=version+1,updated_at=now()
    where id=target.quote_id;
  if not found then raise exception 'PI报价快照不存在'; end if;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'PI_CUSTOMER_FEES_ADJUSTED','sales_order',p_order_id,
      jsonb_build_object('previous',jsonb_build_object(
        'shipping',target.shipping_cost,'balance',target.last_balance_amount,'other',target.other_charge_amount,
        'discount',target.discount_amount,'paypal_rate',target.paypal_fee_percent,
        'total',target.total_amount),
        'revised',jsonb_build_object('shipping',p_shipping_amount,
        'balance',p_balance_amount,'other',p_other_amount,'discount',p_discount_amount,
        'paypal_rate',p_paypal_rate,'total',v_total),
        'currency',target.currency,'reason',btrim(p_reason),
        'revision',target.pi_revision+1));
  insert into public.system_notifications(
    recipient_id,type,category,title,content,href,entity_type,entity_id,dedupe_key,action_status)
  select u.id,'PI_FEE_ADJUSTED',
    case when u.role='WAREHOUSE' then 'STOCK' else 'SALES' end,
    'PI 客户应付费用已调整',
    case when u.role='WAREHOUSE' then
      format('PI订单 %s 的应付额已调整，请在下一批交货代前重新核对可发额度。',target.order_number)
    else format('PI订单 %s 的应付总额已从 %s %s 调整为 %s %s（版本 %s），请核对客户付款与对外单据。',
      target.order_number,target.currency,target.total_amount,target.currency,v_total,target.pi_revision+1) end,
    case when u.role='WAREHOUSE' then '/stock-orders/'||so.id
      when u.role='FINANCE' then '/finance/ledger'
      else '/orders/'||p_order_id end,
    case when u.role='WAREHOUSE' then 'stock_order' else 'sales_order' end,
    case when u.role='WAREHOUSE' then so.id else p_order_id end,
    'pi-fees:'||p_order_id||':'||(target.pi_revision+1)||':'||u.id,'INFO'
  from public.users u
  left join public.stock_orders so on so.sales_order_id=p_order_id
  cross join lateral (select case when u.role='WAREHOUSE' then 'stock.view'
    when u.role='FINANCE' then 'finance.ledger.view' else 'orders.view' end as permission_code) permission
  where u.status='ACTIVE' and u.id<>actor.id
    and (u.id=target.sales_user_id or u.role='FINANCE'
      or (target.payment_shipment_control_required and u.role='WAREHOUSE' and so.id is not null))
    and case
      when exists(select 1 from public.user_permission_overrides o where o.user_id=u.id
        and o.permission_code=permission.permission_code and o.effect='DENY') then false
      when exists(select 1 from public.user_permission_overrides o where o.user_id=u.id
        and o.permission_code=permission.permission_code and o.effect='ALLOW') then true
      else coalesce((select r.enabled from public.role_permission_settings r
        where r.role_code=u.role and r.permission_code=permission.permission_code),false)
    end;
  return jsonb_build_object('revision',target.pi_revision+1,'total_amount',v_total);
end;
$$;
revoke all on function public.adjust_direct_pi_fees(uuid,integer,numeric,numeric,numeric,numeric,numeric,text)
  from public,anon;
grant execute on function public.adjust_direct_pi_fees(uuid,integer,numeric,numeric,numeric,numeric,numeric,text)
  to authenticated;
notify pgrst, 'reload schema';

commit;
