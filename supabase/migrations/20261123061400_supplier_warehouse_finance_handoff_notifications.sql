begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

insert into public.notification_delivery_policies(type,popup_enabled,voice_enabled)
values ('SUPPLIER_FINANCE_REVIEW',true,false),
  ('SUPPLIER_WAREHOUSE_RESULT',false,false)
on conflict(type) do nothing;

create function public.notify_supplier_return_handoff()
returns trigger language plpgsql security definer set search_path = '' as $$
declare recipient public.users; required_code text;
begin
  if tg_op='UPDATE' then
    if old.status=new.status then return new; end if;
    update public.system_notifications set action_status='RESOLVED'
      where type='SUPPLIER_FINANCE_REVIEW' and entity_type='supplier_return'
        and entity_id=new.id and action_status='PENDING';
  end if;
  if new.status in ('PENDING','REVERSAL_REQUESTED') then
    required_code:='suppliers.returns.credit';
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
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status)
      values(recipient.id,'SUPPLIER_FINANCE_REVIEW','SUPPLIER',
        case when new.status='PENDING' then '供应商退货待核款' else '退货冲正待审批' end,
        '仓库已提交供应商退货事项，请核对原送货单和财务影响。',
        '/supplier-returns','supplier_return',new.id,'PENDING');
    end loop;
  elsif new.status in ('CREDITED','DISPUTED','REVERSAL_APPROVED','REVERSED') then
    select * into recipient from public.users u where u.id=new.recorded_by and u.status='ACTIVE';
    if recipient.id is not null then
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status)
      values(recipient.id,'SUPPLIER_WAREHOUSE_RESULT','SUPPLIER',
        case new.status when 'CREDITED' then '退货货款已确认'
          when 'DISPUTED' then '退货货款待核实'
          when 'REVERSAL_APPROVED' then '退货冲正已获批准'
          else '退货冲正已完成' end,
        '财务或仓库已更新供应商退货处理结果，请查看退货记录。',
        '/supplier-returns','supplier_return',new.id,'INFO');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.notify_supplier_return_handoff() from public,anon,authenticated;
create trigger supplier_return_handoff_notify
after insert or update of status on public.supplier_returns
for each row execute function public.notify_supplier_return_handoff();

create function public.notify_supplier_source_change_handoff()
returns trigger language plpgsql security definer set search_path = '' as $$
declare recipient public.users;
begin
  if tg_op='UPDATE' then
    if old.status=new.status then return new; end if;
    update public.system_notifications set action_status='RESOLVED'
      where type='SUPPLIER_FINANCE_REVIEW' and entity_type='supplier_source_change'
        and entity_id=new.id and action_status='PENDING';
  end if;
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
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status)
      values(recipient.id,'SUPPLIER_FINANCE_REVIEW','SUPPLIER','回货来源更正待审核',
        '仓库提交了已锁定回货来源更正，请核对付款、纸单及目标送货单。',
        '/supplier-reconciliation','supplier_source_change',new.id,'PENDING');
    end loop;
  elsif new.status in ('APPLIED','REJECTED') then
    select * into recipient from public.users u where u.id=new.requested_by and u.status='ACTIVE';
    if recipient.id is not null then
      insert into public.system_notifications(recipient_id,type,category,title,content,href,entity_type,entity_id,action_status)
      values(recipient.id,'SUPPLIER_WAREHOUSE_RESULT','SUPPLIER',
        case when new.status='APPLIED' then '回货来源更正已通过' else '回货来源更正未通过' end,
        '财务已处理回货来源更正申请，请查看备货单记录。',
        '/stock-orders/'||new.stock_order_id::text,'stock_order',new.stock_order_id,'INFO');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.notify_supplier_source_change_handoff() from public,anon,authenticated;
create trigger supplier_source_change_handoff_notify
after insert or update of status on public.supplier_receipt_source_change_requests
for each row execute function public.notify_supplier_source_change_handoff();

commit;
