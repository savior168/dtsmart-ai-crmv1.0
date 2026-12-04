begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- A shipment exception is a finance confirmation, never a receipt or an adjustment to PI revenue.
create table public.pi_shipment_releases (
  id uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references public.sales_orders(id) on delete restrict,
  status text not null check (status in ('CONFIRMED','REVOKED')),
  reason_code text not null check (reason_code in ('FX_DIFFERENCE','BANK_FEE','ROUNDING','OTHER')),
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  receipt_reference text check (char_length(receipt_reference) <= 120),
  pi_revision integer not null,
  pi_currency text not null,
  pi_total_amount numeric(16,2) not null,
  receipt_count bigint not null,
  received_amount numeric(16,2) not null,
  confirmed_by uuid not null references public.users(id) on delete restrict,
  confirmed_at timestamptz not null default clock_timestamp(),
  revoked_by uuid references public.users(id) on delete restrict,
  revoked_at timestamptz,
  revocation_note text check (char_length(revocation_note) <= 500),
  expires_at timestamptz not null default (clock_timestamp() + interval '7 days'),
  constraint release_revocation_consistent check (
    (status='CONFIRMED' and revoked_by is null and revoked_at is null)
    or (status='REVOKED' and revoked_by is not null and revoked_at is not null)
  )
);
create index pi_shipment_release_confirmed_lookup on public.pi_shipment_releases(sales_order_id,expires_at desc)
  where status='CONFIRMED';
alter table public.pi_shipment_releases enable row level security;
revoke all on public.pi_shipment_releases from public,anon,authenticated;
grant select on public.pi_shipment_releases to service_role;

insert into public.role_permission_settings(role_code,permission_code,enabled)
select role_code,'finance.shipment_release.manage',role_code='FINANCE'
from (values ('FINANCE'),('SUPERVISOR'),('SALES'),('ORDER_CLERK'),('WAREHOUSE')) roles(role_code)
on conflict (role_code,permission_code) do nothing;

create function public.pi_shipment_release_is_valid(p_order_id uuid) returns boolean
language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.pi_shipment_releases r
    join public.sales_orders pi on pi.id=r.sales_order_id
    cross join lateral (
      select count(*) receipt_count,
        coalesce(sum(e.direction*e.applied_order_amount),0) received_amount
      from public.pi_finance_entries e
      where e.sales_order_id=pi.id and e.entry_kind='RECEIPT'
    ) receipts
    where r.sales_order_id=p_order_id and r.status='CONFIRMED' and r.expires_at>clock_timestamp()
      and pi.payment_shipment_control_required and pi.created_at>=timestamptz '2026-12-01 00:00:00+08'
      and pi.status not in ('DRAFT','CANCELLED') and pi.deleted_at is null
      and pi.pi_revision=r.pi_revision
      and pi.currency=r.pi_currency and pi.total_amount=r.pi_total_amount
      and receipts.receipt_count=r.receipt_count and receipts.received_amount=r.received_amount
      and receipts.received_amount>0 and receipts.received_amount<pi.total_amount
  );
$$;
revoke all on function public.pi_shipment_release_is_valid(uuid) from public,anon,authenticated;
grant execute on function public.pi_shipment_release_is_valid(uuid) to service_role;

create function public.confirm_pi_shipment_release(
  p_order_id uuid,p_reason_code text,p_reason text,p_receipt_reference text default null
) returns public.pi_shipment_releases language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  pi public.sales_orders;
  receipts record;
  result public.pi_shipment_releases;
begin
  if actor_id is null or not public.current_user_has_business_permission('finance.shipment_release.manage') then
    raise exception '无确认财务例外放行权限';
  end if;
  if p_reason_code is null or p_reason_code not in ('FX_DIFFERENCE','BANK_FEE','ROUNDING','OTHER')
    or char_length(btrim(coalesce(p_reason,''))) not between 5 and 500
    or char_length(coalesce(p_receipt_reference,''))>120 then
    raise exception '请填写例外原因和依据';
  end if;
  -- Same lock order as the receipt trigger and shipment RPC.
  perform 1 from public.stock_orders where sales_order_id=p_order_id for update;
  if not found then raise exception 'PI备货单不存在，不能确认交货代放行'; end if;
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

create function public.revoke_pi_shipment_release(p_release_id uuid,p_note text)
returns public.pi_shipment_releases language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  existing public.pi_shipment_releases;
  result public.pi_shipment_releases;
begin
  if actor_id is null or not public.current_user_has_business_permission('finance.shipment_release.manage') then
    raise exception '无撤销财务例外放行权限';
  end if;
  if char_length(btrim(coalesce(p_note,''))) not between 5 and 500 then
    raise exception '请填写撤销原因';
  end if;
  select * into existing from public.pi_shipment_releases where id=p_release_id;
  if existing.id is null then raise exception '放行申请不存在'; end if;
  perform 1 from public.stock_orders where sales_order_id=existing.sales_order_id for update;
  select * into existing from public.pi_shipment_releases where id=p_release_id for update;
  if not exists (select 1 from public.sales_orders pi where pi.id=existing.sales_order_id
      and (pi.sales_user_id=actor_id or public.current_user_has_business_permission('finance.ledger.data_all'))) then
    raise exception '无权操作该PI';
  end if;
  if existing.status<>'CONFIRMED' then
    raise exception '放行状态已变化，请刷新后重试';
  end if;
  update public.pi_shipment_releases set status='REVOKED',revoked_by=actor_id,
    revoked_at=clock_timestamp(),revocation_note=btrim(p_note)
    where id=p_release_id returning * into result;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor_id,'PI_SHIPMENT_RELEASE_REVOKED','sales_order',existing.sales_order_id,
      jsonb_build_object('release_id',result.id,'note',result.revocation_note));
  return result;
end $$;
revoke all on function public.revoke_pi_shipment_release(uuid,text) from public,anon,authenticated;
grant execute on function public.revoke_pi_shipment_release(uuid,text) to authenticated;

-- Retain all physical checks; bypass only the receipt amount cap after a valid approval.
do $migration$
declare
  definition text := pg_get_functiondef('public.record_stock_shipment_quantities(uuid,jsonb,timestamptz,text,numeric,numeric,numeric)'::regprocedure);
  marker text := '    partial_allowed boolean;';
  partial_guard text := 'if net_received<pi.total_amount and partial_allowed is distinct from true then';
  amount_guard text := 'if (remaining_units=0 and net_received<pi.total_amount)';
begin
  if length(definition)-length(replace(definition,marker,''))<>length(marker)
    or length(definition)-length(replace(definition,partial_guard,''))<>length(partial_guard)
    or length(definition)-length(replace(definition,amount_guard,''))<>length(amount_guard) then
    raise exception '发货函数已变化，需人工复核后才能增加财务放行守卫';
  end if;
  definition := replace(definition,marker,marker||E'\n    release_valid boolean;');
  definition := replace(definition,
    '    select allow_partial_paid_handoff into partial_allowed from public.pi_shipment_policy where id=true;',
    E'    release_valid := public.pi_shipment_release_is_valid(pi.id);\n    select allow_partial_paid_handoff into partial_allowed from public.pi_shipment_policy where id=true;');
  definition := replace(definition,partial_guard,
    'if not release_valid and net_received<pi.total_amount and partial_allowed is distinct from true then');
  definition := replace(definition,amount_guard,
    'if not release_valid and ((remaining_units=0 and net_received<pi.total_amount)');
  definition := replace(definition,
    'or (remaining_units>0 and net_received<pi.total_amount and net_received<cumulative_product_value) then',
    'or (remaining_units>0 and net_received<pi.total_amount and net_received<cumulative_product_value)) then');
  execute definition;
end;
$migration$;
commit;
