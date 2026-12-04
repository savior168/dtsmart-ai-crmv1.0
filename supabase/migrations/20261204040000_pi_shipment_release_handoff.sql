begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.pi_shipment_releases drop constraint pi_shipment_releases_reason_code_check;
alter table public.pi_shipment_releases add constraint pi_shipment_releases_reason_code_check
  check (reason_code in ('FX_DIFFERENCE','BANK_FEE','ROUNDING','OUTSTANDING_BALANCE','OTHER'));

create or replace function public.confirm_pi_shipment_release(
  p_order_id uuid,p_reason_code text,p_reason text,p_receipt_reference text default null
) returns public.pi_shipment_releases language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  pi public.sales_orders;
  receipts record;
  result public.pi_shipment_releases;
  stock_id uuid;
begin
  if actor_id is null or not public.current_user_has_business_permission('finance.shipment_release.manage') then
    raise exception '无确认财务例外放行权限';
  end if;
  if p_reason_code is null or p_reason_code not in ('FX_DIFFERENCE','BANK_FEE','ROUNDING','OUTSTANDING_BALANCE','OTHER')
    or char_length(btrim(coalesce(p_reason,''))) not between 5 and 500
    or char_length(coalesce(p_receipt_reference,''))>120 then
    raise exception '请填写例外原因和依据';
  end if;
  select id into stock_id from public.stock_orders where sales_order_id=p_order_id for update;
  if stock_id is null then raise exception 'PI备货单不存在，不能确认交货代放行'; end if;
  select * into pi from public.sales_orders where id=p_order_id for update;
  if pi.id is not null and pi.sales_user_id is distinct from actor_id
    and not public.current_user_has_business_permission('finance.ledger.data_all') then
    raise exception '无权操作该PI';
  end if;
  if pi.id is null or pi.status in ('DRAFT','CANCELLED') or pi.deleted_at is not null
    or not pi.payment_shipment_control_required or pi.created_at<timestamptz '2026-12-01 00:00:00+08'
    or pi.total_amount<=0 then
    raise exception '该PI不适用财务例外放行';
  end if;
  if not exists (select 1 from public.stock_order_items item where item.stock_order_id=stock_id
    and item.pi_amendment_cancelled_at is null and item.shipped_quantity<item.quantity) then
    raise exception '该PI产品已全部交货代，无需再次放行';
  end if;
  select count(*) receipt_count,coalesce(sum(direction*applied_order_amount),0) received_amount
    into receipts from public.pi_finance_entries
    where sales_order_id=pi.id and entry_kind='RECEIPT';
  if receipts.received_amount<=0 or receipts.received_amount>=pi.total_amount then
    raise exception '仅有效部分回款的PI可申请例外放行';
  end if;
  if public.pi_shipment_release_is_valid(pi.id) then raise exception '当前PI已有有效财务放行'; end if;
  insert into public.pi_shipment_releases(sales_order_id,status,reason_code,reason,receipt_reference,
    pi_revision,pi_currency,pi_total_amount,receipt_count,received_amount,confirmed_by)
  values(pi.id,'CONFIRMED',p_reason_code,btrim(p_reason),nullif(btrim(coalesce(p_receipt_reference,'')),''),
    pi.pi_revision,pi.currency,pi.total_amount,receipts.receipt_count,receipts.received_amount,actor_id)
  returning * into result;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor_id,'PI_SHIPMENT_RELEASE_CONFIRMED','sales_order',pi.id,
      jsonb_build_object('release_id',result.id,'reason_code',result.reason_code,'reason',result.reason,
        'received',result.received_amount,'total',result.pi_total_amount));
  return result;
end $$;
revoke all on function public.confirm_pi_shipment_release(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.confirm_pi_shipment_release(uuid,text,text,text) to authenticated;

insert into public.notification_delivery_policies(type,popup_enabled,voice_enabled)
values ('PI_SHIPMENT_RELEASE_CHANGED',false,false)
on conflict(type) do nothing;

create function public.notify_pi_shipment_release_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  pi record;
  stock_id uuid;
  recipient record;
begin
  if tg_op='UPDATE' and old.status=new.status then return new; end if;
  select order_number,sales_user_id,prepared_by into pi from public.sales_orders where id=new.sales_order_id;
  select id into stock_id from public.stock_orders where sales_order_id=new.sales_order_id;
  if stock_id is null then return new; end if;
  for recipient in select distinct u.id from public.users u
    where u.status='ACTIVE' and (u.id in (pi.sales_user_id,pi.prepared_by) or u.role='WAREHOUSE') loop
    insert into public.system_notifications
      (recipient_id,type,category,title,content,href,entity_type,entity_id,dedupe_key,action_status)
    values(recipient.id,'PI_SHIPMENT_RELEASE_CHANGED','STOCK',
      case when new.status='CONFIRMED' then '财务已放行交货代' else '财务已撤销交货代放行' end,
      format('PI %s：%s。请按当前发货状态核对；放行不代表客户已结清。',
        pi.order_number,case when new.status='CONFIRMED' then '财务已确认放行' else '财务已撤销放行' end),
      '/stock-orders/'||stock_id,'stock_order',stock_id,
      'pi-shipment-release:'||new.id||':'||new.status,'INFO')
    on conflict do nothing;
  end loop;
  return new;
end $$;
revoke all on function public.notify_pi_shipment_release_change() from public,anon,authenticated;
create trigger pi_shipment_release_notify after insert or update of status on public.pi_shipment_releases
  for each row execute function public.notify_pi_shipment_release_change();
commit;
