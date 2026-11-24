begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Keep the effective ledger unchanged until finance approves, but make the
-- exact return/source-change documents visible in notifications and deep links.
create or replace function public.notify_supplier_return_handoff()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  recipient public.users;
  required_code text;
  supplier_code text;
  note_number text;
  order_numbers text;
  return_quantity bigint;
  return_amount numeric(18,2);
  body text;
  event_title text;
begin
  if tg_op='UPDATE' then
    if old.status=new.status then return new; end if;
    update public.system_notifications set action_status='RESOLVED'
      where type='SUPPLIER_FINANCE_REVIEW' and entity_type='supplier_return'
        and entity_id=new.id and action_status='PENDING';
  end if;
  select s.system_code,n.note_number,
    coalesce(sum(l.quantity),0),coalesce(sum(l.amount_cny),0)
    into supplier_code,note_number,return_quantity,return_amount
    from public.supplier_returns r
    left join public.suppliers s on s.id=r.supplier_id
    left join public.supplier_delivery_notes n on n.id=r.delivery_note_id
    left join public.supplier_return_lines l on l.supplier_return_id=r.id
    where r.id=new.id
    group by s.system_code,n.note_number;
  select string_agg(ref,'、' order by ref) into order_numbers from (
    select distinct coalesce(nullif(so.warehouse_reference_number,''),so.stock_number) as ref
    from public.supplier_return_lines l
    join public.stock_order_items i on i.id=l.stock_order_item_id
    join public.stock_orders so on so.id=i.stock_order_id
    where l.supplier_return_id=new.id
  ) linked;
  supplier_code:=coalesce(supplier_code,'未知供应商');
  note_number:=coalesce(note_number,'未知送货单');
  order_numbers:=coalesce(order_numbers,'未关联PI');
  if new.status in ('PENDING','REVERSAL_REQUESTED') then
    required_code:='suppliers.returns.credit';
    event_title:=case when new.status='PENDING' then '供应商退货待核款' else '退货冲正待审批' end;
    body:=supplier_code||' · 送货单 '||note_number||' · PI/备货单 '||order_numbers
      ||' · '||return_quantity::text||' 件 / CNY '||to_char(return_amount,'FM999999999999990.00')
      ||'。请核对供应商扣款及应付影响。';
    for recipient in select * from public.users u
      where u.role in ('FINANCE','ADMIN') and u.status='ACTIVE'
        and (u.locked_until is null or u.locked_until<=now())
        and u.id<>new.recorded_by
        and (u.role='ADMIN' or (
          coalesce((select o.effect='ALLOW' from public.user_permission_overrides o
            where o.user_id=u.id and o.permission_code=required_code),
            (select r.enabled from public.role_permission_settings r
              where r.role_code=u.role and r.permission_code=required_code),false)
          and coalesce((select o.effect='ALLOW' from public.user_permission_overrides o
            where o.user_id=u.id and o.permission_code='suppliers.returns.view'),
            (select r.enabled from public.role_permission_settings r
              where r.role_code=u.role and r.permission_code='suppliers.returns.view'),false)
        )) loop
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status,metadata)
      values(recipient.id,'SUPPLIER_FINANCE_REVIEW','SUPPLIER',event_title,body,
        '/supplier-returns?return_id='||new.id::text,'supplier_return',new.id,'PENDING',
        jsonb_build_object('return_id',new.id,'supplier_code',supplier_code,
          'delivery_note_id',new.delivery_note_id,'delivery_note_number',note_number,
          'order_numbers',order_numbers,'quantity',return_quantity,'amount_cny',return_amount,
          'status',new.status));
    end loop;
  elsif new.status in ('CREDITED','DISPUTED','REVERSAL_APPROVED','REVERSED') then
    select * into recipient from public.users u where u.id=new.recorded_by and u.status='ACTIVE';
    if recipient.id is not null then
      event_title:=case new.status when 'CREDITED' then '退货货款已确认'
        when 'DISPUTED' then '退货货款待核实'
        when 'REVERSAL_APPROVED' then '退货冲正已获批准'
        else '退货冲正已完成' end;
      body:=supplier_code||' · 送货单 '||note_number||' · PI/备货单 '||order_numbers
        ||' · '||return_quantity::text||' 件 / CNY '||to_char(return_amount,'FM999999999999990.00')
        ||'。处理结果：'||event_title||'。';
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status,metadata)
      values(recipient.id,'SUPPLIER_WAREHOUSE_RESULT','SUPPLIER',event_title,body,
        '/supplier-returns?return_id='||new.id::text,'supplier_return',new.id,'INFO',
        jsonb_build_object('return_id',new.id,'supplier_code',supplier_code,
          'delivery_note_id',new.delivery_note_id,'delivery_note_number',note_number,
          'order_numbers',order_numbers,'quantity',return_quantity,'amount_cny',return_amount,
          'status',new.status));
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.notify_supplier_source_change_handoff()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  recipient public.users;
  stock public.stock_orders;
  item public.stock_order_items;
  source_note public.supplier_delivery_notes;
  source_supplier public.suppliers;
  destination_supplier public.suppliers;
  event_title text;
  body text;
  stock_reference text;
begin
  if tg_op='UPDATE' then
    if old.status=new.status then return new; end if;
    update public.system_notifications set action_status='RESOLVED'
      where type='SUPPLIER_FINANCE_REVIEW' and entity_type='supplier_source_change'
        and entity_id=new.id and action_status='PENDING';
  end if;
  select * into stock from public.stock_orders where id=new.stock_order_id;
  select * into item from public.stock_order_items where id=(
    select stock_order_item_id from public.supplier_receipt_allocations where id=new.original_allocation_id);
  select * into source_note from public.supplier_delivery_notes where id=new.source_note_id;
  select * into source_supplier from public.suppliers where id=source_note.supplier_id;
  select * into destination_supplier from public.suppliers where id=new.destination_supplier_id;
  stock_reference:=coalesce(nullif(stock.warehouse_reference_number,''),nullif(stock.stock_number,''),stock.id::text);
  if new.status='PENDING' then
    for recipient in select * from public.users u
      where u.role in ('FINANCE','ADMIN') and u.status='ACTIVE'
        and (u.locked_until is null or u.locked_until<=now()) and u.id<>new.requested_by
        and (u.role='ADMIN' or not exists (
          select 1 from (values ('supplier.reconciliation.view'),
            ('supplier.reconciliation.manage'),('supplier.documents.view')) as needed(code)
          where coalesce((select o.effect='ALLOW' from public.user_permission_overrides o
              where o.user_id=u.id and o.permission_code=needed.code),
            (select r.enabled from public.role_permission_settings r
              where r.role_code=u.role and r.permission_code=needed.code),false)=false
        )) loop
      event_title:='回货来源更正待财务审核';
      body:='备货单 '||stock_reference||' · PI '||coalesce(stock.quote_number,'—')
        ||' · 第 '||coalesce(item.line_number::text,'—')||' 项 · '||new.quantity::text||' 件：'
        ||coalesce(source_supplier.system_code,'原供应商')||' · '||coalesce(source_note.note_number,'原送货单')
        ||' → '||coalesce(destination_supplier.system_code,'目标供应商')||' · '||new.destination_note_number
        ||'。原账本暂未变更，请核对付款、纸单及应付归属。';
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status,metadata)
      values(recipient.id,'SUPPLIER_FINANCE_REVIEW','SUPPLIER',event_title,body,
        '/stock-orders/'||new.stock_order_id::text||'#source-change-request-'||new.id::text,
        'supplier_source_change',new.id,'PENDING',
        jsonb_build_object('source_change_id',new.id,'stock_order_id',new.stock_order_id,
          'stock_reference',stock_reference,'pi_number',stock.quote_number,
          'line_number',item.line_number,'quantity',new.quantity,
          'source_supplier_code',source_supplier.system_code,'source_note_number',source_note.note_number,
          'destination_supplier_code',destination_supplier.system_code,
          'destination_note_number',new.destination_note_number,'status',new.status));
    end loop;
  elsif new.status in ('APPLIED','REJECTED') then
    select * into recipient from public.users u where u.id=new.requested_by and u.status='ACTIVE';
    if recipient.id is not null then
      event_title:=case when new.status='APPLIED' then '回货来源更正已通过' else '回货来源更正未通过' end;
      body:='备货单 '||stock_reference||' · PI '||coalesce(stock.quote_number,'—')
        ||' · 第 '||coalesce(item.line_number::text,'—')||' 项 · '||new.quantity::text||' 件：'
        ||coalesce(source_supplier.system_code,'原供应商')||' · '||coalesce(source_note.note_number,'原送货单')
        ||' → '||coalesce(destination_supplier.system_code,'目标供应商')||' · '||new.destination_note_number
        ||'。'||case when new.status='APPLIED' then '财务已核准，来源已转移并留痕。' else '财务已驳回，原账本保持不变。' end;
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status,metadata)
      values(recipient.id,'SUPPLIER_WAREHOUSE_RESULT','SUPPLIER',event_title,body,
        '/stock-orders/'||new.stock_order_id::text||'#source-change-request-'||new.id::text,
        'supplier_source_change',new.id,'INFO',
        jsonb_build_object('source_change_id',new.id,'stock_order_id',new.stock_order_id,
          'stock_reference',stock_reference,'pi_number',stock.quote_number,
          'line_number',item.line_number,'quantity',new.quantity,
          'source_supplier_code',source_supplier.system_code,'source_note_number',source_note.note_number,
          'destination_supplier_code',destination_supplier.system_code,
          'destination_note_number',new.destination_note_number,'status',new.status));
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.notify_supplier_return_handoff() from public,anon,authenticated;
revoke all on function public.notify_supplier_source_change_handoff() from public,anon,authenticated;

commit;
