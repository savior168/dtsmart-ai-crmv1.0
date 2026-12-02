-- A submitted PI may have warehouse and accounting history. Deletion removes
-- a cancelled PI from active PI lists without destroying that history.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.sales_orders add column deleted_at timestamptz;
create index sales_orders_visible_list_idx on public.sales_orders(created_at desc)
  where deleted_at is null;

insert into public.role_permission_settings(role_code,permission_code,enabled)
values ('SALES','orders.delete_cancelled',false),
       ('SUPERVISOR','orders.delete_cancelled',false),
       ('ORDER_CLERK','orders.delete_cancelled',false),
       ('WAREHOUSE','orders.delete_cancelled',false),
       ('FINANCE','orders.delete_cancelled',false),
       ('ADMIN','orders.delete_cancelled',true)
on conflict(role_code,permission_code) do nothing;

create function public.delete_cancelled_pi(p_order_id uuid,p_expected_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor public.users;
  target public.sales_orders;
begin
  select * into actor from public.users where id = auth.uid() and status = 'ACTIVE';
  if actor.id is null or not public.current_user_has_business_permission('orders.delete_cancelled') then
    raise exception '没有删除已取消PI的权限';
  end if;
  select * into target from public.sales_orders where id = p_order_id for update;
  if target.id is null or target.deleted_at is not null then raise exception 'PI不存在或已删除'; end if;
  if not public.current_user_has_business_permission('orders.data_all')
    and coalesce(target.prepared_by,target.sales_user_id) is distinct from actor.id then
    raise exception '只能删除本人可操作范围的PI';
  end if;
  if target.confirmation_method <> 'DIRECT_PI' or target.status <> 'CANCELLED' then
    raise exception '仅已取消的PI可执行此操作';
  end if;
  if target.pi_revision is distinct from p_expected_revision then
    raise exception 'PI已更新，请刷新后重试';
  end if;
  update public.sales_orders set deleted_at = now() where id = target.id;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
  values(actor.id,'PI_CANCELLED_DELETE','sales_order',target.id,
    jsonb_build_object('order_number',target.order_number,'revision',target.pi_revision,
      'stock_history_retained',true));
end $$;

revoke all on function public.delete_cancelled_pi(uuid,integer) from public,anon;
grant execute on function public.delete_cancelled_pi(uuid,integer) to authenticated;
commit;
