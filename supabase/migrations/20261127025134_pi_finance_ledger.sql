begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Existing PIs keep the former physical handoff rules, including after an
-- amendment. Only PIs inserted after this migration opt into payment control.
alter table public.sales_orders add column payment_shipment_control_required boolean not null default false;
alter table public.sales_orders alter column payment_shipment_control_required set default true;
create function public.guard_pi_payment_shipment_control() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if not new.payment_shipment_control_required then
      raise exception '新建PI必须启用回款出货规则';
    end if;
    return new;
  end if;
  if new.payment_shipment_control_required is distinct from old.payment_shipment_control_required then
    raise exception 'PI出货规则按创建时间固定，不允许修改';
  end if;
  return new;
end $$;
revoke all on function public.guard_pi_payment_shipment_control() from public,anon,authenticated;
create trigger pi_payment_shipment_control_immutable before insert or update of payment_shipment_control_required
  on public.sales_orders for each row execute function public.guard_pi_payment_shipment_control();

create table public.pi_shipment_policy (
  id boolean primary key default true check (id),
  allow_partial_paid_handoff boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete restrict
);
insert into public.pi_shipment_policy(id,allow_partial_paid_handoff) values (true,true);
alter table public.pi_shipment_policy enable row level security;
revoke all on public.pi_shipment_policy from public,anon,authenticated;
grant select on public.pi_shipment_policy to service_role;

create function public.set_pi_shipment_policy(p_allow_partial boolean,p_expected_updated_at timestamptz)
returns public.pi_shipment_policy language plpgsql security definer set search_path = '' as $$
declare actor public.users;
  previous public.pi_shipment_policy;
  changed public.pi_shipment_policy;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role<>'ADMIN' then raise exception '仅系统管理员可调整出货规则'; end if;
  if p_allow_partial is null then raise exception '出货规则无效'; end if;
  select * into previous from public.pi_shipment_policy where id=true for update;
  if previous.id is null or previous.updated_at is distinct from p_expected_updated_at then
    raise exception '出货规则已更新，请刷新后重试';
  end if;
  if previous.allow_partial_paid_handoff=p_allow_partial then return previous; end if;
  update public.pi_shipment_policy set allow_partial_paid_handoff=p_allow_partial,
    updated_at=clock_timestamp(),updated_by=actor.id where id=true returning * into changed;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
  values(actor.id,'PI_PARTIAL_SHIPMENT_POLICY','system_setting',actor.id,
    jsonb_build_object('before',previous.allow_partial_paid_handoff,
      'after',changed.allow_partial_paid_handoff));
  return changed;
end $$;
revoke all on function public.set_pi_shipment_policy(boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.set_pi_shipment_policy(boolean,timestamptz) to authenticated;

-- A single append-only ledger keeps receipts and finance-paid costs separate
-- from PI charges and warehouse expenses. Reversals never rewrite history.
create table public.pi_finance_entries (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  sales_order_id uuid not null references public.sales_orders(id) on delete restrict,
  entry_kind text not null check (entry_kind in ('RECEIPT','INTERNATIONAL_LOGISTICS','OTHER_COST')),
  entry_date date not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount numeric(16,2) not null check (amount > 0),
  amount_cny numeric(16,2) not null check (amount_cny > 0),
  applied_order_amount numeric(16,2),
  payment_account_id uuid references public.pi_payment_accounts(id) on delete restrict,
  reference_number text check (char_length(reference_number) <= 120),
  item_name text check (char_length(item_name) <= 100),
  note text check (char_length(note) <= 500),
  direction smallint not null default 1 check (direction in (-1,1)),
  reverses_entry_id uuid unique references public.pi_finance_entries(id) on delete restrict,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint pi_finance_entry_fields check (
    (entry_kind = 'RECEIPT' and applied_order_amount > 0 and item_name is null)
    or (entry_kind = 'INTERNATIONAL_LOGISTICS' and applied_order_amount is null and payment_account_id is null and item_name is null)
    or (entry_kind = 'OTHER_COST' and applied_order_amount is null and payment_account_id is null
      and char_length(btrim(coalesce(item_name,''))) between 2 and 100)
  ),
  constraint pi_finance_reversal_fields check (
    (direction = 1 and reverses_entry_id is null)
    or (direction = -1 and reverses_entry_id is not null and char_length(btrim(coalesce(note,''))) >= 2)
  )
);
create index pi_finance_entries_order_date_idx on public.pi_finance_entries(sales_order_id,entry_date,created_at);
alter table public.pi_finance_entries enable row level security;
revoke all on public.pi_finance_entries from public,anon,authenticated;
grant select,insert on public.pi_finance_entries to service_role;

create function public.audit_pi_finance_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
  values(new.created_by,
    case when new.direction = -1 then 'PI_FINANCE_REVERSAL' else 'PI_FINANCE_ENTRY' end,
    'sales_order',new.sales_order_id,
    jsonb_build_object('entry_id',new.id,'kind',new.entry_kind,'currency',new.currency,
      'amount',new.amount,'amount_cny',new.amount_cny,'applied_order_amount',new.applied_order_amount,
      'reverses_entry_id',new.reverses_entry_id));
  return new;
end $$;
revoke all on function public.audit_pi_finance_entry() from public,anon,authenticated;
create trigger pi_finance_entry_audit after insert on public.pi_finance_entries
  for each row execute function public.audit_pi_finance_entry();

-- An expense review attests to the exact PI/cost/ledger snapshot, including
-- explicit confirmation that an absent optional fee is zero. A later change
-- produces a different fingerprint and makes the previous review ineffective.
create table public.pi_finance_cost_reviews (
  id uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references public.sales_orders(id) on delete restrict,
  snapshot_hash text not null check (snapshot_hash ~ '^[0-9a-f]{64}$'),
  reviewed_by uuid not null references public.users(id) on delete restrict,
  reviewed_at timestamptz not null default now()
);
create index pi_finance_cost_reviews_latest_idx
  on public.pi_finance_cost_reviews(sales_order_id,reviewed_at desc,id desc);
alter table public.pi_finance_cost_reviews enable row level security;
revoke all on public.pi_finance_cost_reviews from public,anon,authenticated;
grant select,insert on public.pi_finance_cost_reviews to service_role;

create function public.audit_pi_finance_cost_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
  values(new.reviewed_by,'PI_FINANCE_COSTS_REVIEWED','sales_order',new.sales_order_id,
    jsonb_build_object('review_id',new.id,'snapshot_hash',new.snapshot_hash));
  return new;
end $$;
revoke all on function public.audit_pi_finance_cost_review() from public,anon,authenticated;
create trigger pi_finance_cost_review_audit after insert on public.pi_finance_cost_reviews
  for each row execute function public.audit_pi_finance_cost_review();

-- Keep direct database permission checks aligned with the new page/action tree.
do $migration$
declare definition text := pg_get_functiondef('public.current_user_has_business_permission(text)'::regprocedure);
  marker text := $old$    when p_permission like 'pi.rates.%' then 'pi.rates.view'$old$;
  supplier_marker text := $old$    when p_permission like 'suppliers.%' then 'suppliers.view'$old$;
begin
  if length(definition)-length(replace(definition,marker,'')) <> length(marker) then
    raise exception 'Finance permission parent mapping changed; review required';
  end if;
  execute replace(definition,marker,
    $new$    when p_permission like 'finance.%' then 'finance.ledger.view'
    when p_permission like 'pi.rates.%' then 'pi.rates.view'$new$);
  definition := pg_get_functiondef('public.current_user_has_business_permission(text)'::regprocedure);
  if length(definition)-length(replace(definition,supplier_marker,'')) <> length(supplier_marker) then
    raise exception 'Supplier document permission parent mapping changed; review required';
  end if;
  execute replace(definition,supplier_marker,
    $new$    when p_permission = 'supplier.documents.void' then 'supplier.reconciliation.view'
    when p_permission like 'supplier.documents.%' then 'supplier.documents.view'
    when p_permission like 'suppliers.%' then 'suppliers.view'$new$);
end;
$migration$;

-- Viewing the ledger does not grant either write access or pure-profit data.
insert into public.role_permission_settings(role_code,permission_code,enabled)
values ('FINANCE','finance.ledger.view',true),('FINANCE','finance.ledger.data_all',true)
on conflict(role_code,permission_code) do nothing;
insert into public.role_permission_settings(role_code,permission_code,enabled)
select role_code,permission_code,false
from (values ('SUPERVISOR'),('SALES'),('ORDER_CLERK'),('WAREHOUSE'),('FINANCE')) roles(role_code)
cross join (values ('finance.ledger.data_all'),('finance.receipts.manage'),('finance.expenses.manage'),('finance.net_profit.view')) permissions(permission_code)
on conflict(role_code,permission_code) do nothing;

-- Serialize any receipt change with warehouse shipment. A reversal cannot
-- race past a shipment approved using the previous net receipt amount.
create function public.lock_stock_on_pi_receipt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pi_currency text;
begin
  if new.entry_kind='RECEIPT' then
    select currency into pi_currency from public.sales_orders where id=new.sales_order_id;
    if pi_currency is null or new.currency is distinct from pi_currency
      or new.applied_order_amount is distinct from new.amount then
      raise exception '客户回款必须按PI币种登记，抵扣金额必须等于实际原币到账金额';
    end if;
    perform 1 from public.stock_orders where sales_order_id=new.sales_order_id for update;
  end if;
  return new;
end $$;
revoke all on function public.lock_stock_on_pi_receipt() from public,anon,authenticated;
create trigger pi_receipt_stock_lock before insert on public.pi_finance_entries
  for each row execute function public.lock_stock_on_pi_receipt();

-- The retired whole-line RPC remains executable in older clients. Close that
-- bypass; the current UI only calls record_stock_shipment_quantities.
revoke execute on function public.record_stock_shipment(uuid,uuid[],timestamptz,text,numeric,numeric,numeric)
  from public,anon,authenticated;

-- Keep the existing physical shipment checks. Require net receipts in the PI
-- currency to cover cumulative product value. The final batch must cover the
-- whole PI amount, including shipping, discounts, and other PI-level charges.
do $migration$
declare definition text := pg_get_functiondef('public.record_stock_shipment_quantities(uuid,jsonb,timestamptz,text,numeric,numeric,numeric)'::regprocedure);
  marker text := $old$  if target.id is null then raise exception '备货单不存在'; end if;$old$;
begin
  if length(definition)-length(replace(definition,marker,'')) <> length(marker) then
    raise exception 'Shipment function changed; review receipt guard before release';
  end if;
  execute replace(definition,marker,
    $new$  if target.id is null then raise exception '备货单不存在'; end if;
  declare
    pi public.sales_orders;
    net_received numeric;
    partial_allowed boolean;
    cumulative_product_value numeric;
    remaining_units bigint;
    unmatched_lines bigint;
  begin
    select * into pi from public.sales_orders where id=target.sales_order_id;
    if pi.payment_shipment_control_required then
    if pi.id is null or pi.status in ('DRAFT','CANCELLED') or pi.total_amount is null or pi.total_amount<=0 then
      raise exception 'PI尚未生效或应收金额无效，不能交货代';
    end if;
    if exists (select 1 from public.pi_finance_entries e where e.sales_order_id=pi.id
        and e.entry_kind='RECEIPT' and e.currency is distinct from pi.currency) then
      raise exception 'PI回款币种与订单不一致，请财务核对';
    end if;
    select coalesce(sum(e.direction*e.applied_order_amount),0) into net_received
      from public.pi_finance_entries e where e.sales_order_id=pi.id and e.entry_kind='RECEIPT';
    if net_received<=0 then raise exception 'PI尚无有效回款，不能交货代'; end if;
    select allow_partial_paid_handoff into partial_allowed from public.pi_shipment_policy where id=true;
    if net_received<pi.total_amount and partial_allowed is distinct from true then
      raise exception '部分到账交货代已关闭，须足额到账后交货代';
    end if;
    with selection as (
      select (x.value->>'item_id')::uuid item_id,(x.value->>'quantity')::integer quantity
      from jsonb_array_elements(p_lines) x(value)
    ), product_values as (
      select item.id,item.quantity,item.shipped_quantity,sale.unit_price,
        coalesce(selection.quantity,0) batch_quantity
      from public.stock_order_items item
      left join public.sales_order_items sale on sale.sales_order_id=pi.id
        and sale.line_number=item.line_number and sale.pi_amendment_cancelled_at is null
      left join selection on selection.item_id=item.id
      where item.stock_order_id=target.id and item.pi_amendment_cancelled_at is null
    )
    select coalesce(sum((shipped_quantity+batch_quantity)*unit_price),0),
      coalesce(sum(quantity-shipped_quantity-batch_quantity),0),
      count(*) filter (where unit_price is null or unit_price<0)
    into cumulative_product_value,remaining_units,unmatched_lines from product_values;
    if unmatched_lines>0 or remaining_units<0 then
      raise exception 'PI产品金额与备货项不一致，请刷新并核对后重试';
    end if;
    if (remaining_units=0 and net_received<pi.total_amount)
      or (remaining_units>0 and net_received<pi.total_amount and net_received<cumulative_product_value) then
      raise exception '本批交货金额超过PI有效回款可覆盖金额，请财务登记到账后重试';
    end if;
    end if;
  end;$new$);
end;
$migration$;
commit;
