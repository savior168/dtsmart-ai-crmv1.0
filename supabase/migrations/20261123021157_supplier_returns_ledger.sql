begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

insert into public.role_permission_settings(role_code,permission_code,enabled)
values ('WAREHOUSE','suppliers.returns.view',true),
  ('WAREHOUSE','suppliers.returns.manage',true),
  ('WAREHOUSE','suppliers.returns.credit',false),
  ('FINANCE','suppliers.returns.view',true),
  ('FINANCE','suppliers.returns.manage',false),
  ('FINANCE','suppliers.returns.credit',true)
on conflict(role_code,permission_code) do nothing;

do $$
declare definition text;
  old_rule constant text := 'when p_permission like ''suppliers.%'' then ''suppliers.view''';
begin
  definition:=pg_get_functiondef('public.current_user_has_business_permission(text)'::regprocedure);
  if strpos(definition,old_rule)=0 then
    raise exception '数据库权限映射已变化，请人工核对供应商退货页面权限'; end if;
  definition:=replace(definition,old_rule,
    'when p_permission like ''suppliers.returns.%'' then ''suppliers.returns.view'''||E'\n    '||old_rule);
  execute definition;
end;
$$;

-- A physical return is recorded by warehouse first. Finance alone posts its
-- credit. Neither action rewrites the original receipt or payment history.
create table public.supplier_returns (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  delivery_note_id uuid not null references public.supplier_delivery_notes(id) on delete restrict,
  returned_on date not null,
  reason text not null check (char_length(btrim(reason)) between 4 and 1000),
  evidence_path text,
  status text not null default 'PENDING' check (status in
    ('PENDING','CREDITED','DISPUTED','CANCELLED','REVERSAL_REQUESTED','REVERSAL_APPROVED','REVERSED')),
  recorded_by uuid not null references public.users(id),
  recorded_at timestamptz not null default now(),
  reviewed_by uuid references public.users(id),
  reviewed_at timestamptz,
  review_note text,
  reversal_requested_by uuid references public.users(id),
  reversal_requested_at timestamptz,
  reversal_reason text,
  reversed_by uuid references public.users(id),
  reversed_at timestamptz,
  replaces_return_id uuid unique references public.supplier_returns(id) on delete restrict
);
create index supplier_returns_note_idx on public.supplier_returns(delivery_note_id,recorded_at desc);
create index supplier_returns_supplier_idx on public.supplier_returns(supplier_id,recorded_at desc);

create table public.supplier_return_lines (
  id uuid primary key default gen_random_uuid(),
  supplier_return_id uuid not null references public.supplier_returns(id) on delete restrict,
  receipt_allocation_id uuid not null references public.supplier_receipt_allocations(id) on delete restrict,
  stock_order_item_id uuid not null references public.stock_order_items(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  prepared_reduction integer not null default 0 check (prepared_reduction >= 0 and prepared_reduction <= quantity),
  purchase_unit_price_cny numeric(14,2) not null check (purchase_unit_price_cny >= 0),
  amount_cny numeric(18,2) generated always as (quantity * purchase_unit_price_cny) stored,
  credit_allocation_id uuid unique references public.supplier_receipt_allocations(id) on delete restrict,
  reversal_allocation_id uuid unique references public.supplier_receipt_allocations(id) on delete restrict,
  unique(supplier_return_id,receipt_allocation_id)
);
create index supplier_return_lines_receipt_idx on public.supplier_return_lines(receipt_allocation_id);
create index supplier_return_lines_item_idx on public.supplier_return_lines(stock_order_item_id);
alter table public.supplier_receipt_allocations
  add column return_reversal_of uuid unique
    references public.supplier_receipt_allocations(id) on delete restrict;
alter table public.supplier_receipt_allocations
  drop constraint supplier_receipt_correction_check;
alter table public.supplier_receipt_allocations
  add constraint supplier_receipt_correction_check check (
    (correction_of is null and return_reversal_of is null
      and quantity > 0 and correction_reason is null)
    or (correction_of is not null and return_reversal_of is null
      and quantity < 0 and nullif(btrim(correction_reason),'') is not null)
    or (correction_of is null and return_reversal_of is not null
      and quantity > 0 and nullif(btrim(correction_reason),'') is not null)
  );
alter table public.supplier_returns enable row level security;
alter table public.supplier_return_lines enable row level security;
revoke all on public.supplier_returns,public.supplier_return_lines from public,anon,authenticated;

-- Paid or verified receipts require a second-person finance decision before
-- their provenance moves. The cash ledger is never rewritten or zeroed.
create table public.supplier_receipt_source_change_requests (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  stock_order_id uuid not null references public.stock_orders(id) on delete restrict,
  original_allocation_id uuid not null references public.supplier_receipt_allocations(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  destination_supplier_id uuid not null references public.suppliers(id) on delete restrict,
  destination_note_number text not null check (char_length(btrim(destination_note_number)) between 1 and 100),
  destination_document_date date not null,
  reason text not null check (char_length(btrim(reason)) between 2 and 500),
  expected_unit_price_cny numeric(14,2) not null check (expected_unit_price_cny >= 0),
  source_paid_cny numeric(18,2) not null check (source_paid_cny >= 0),
  source_paper_snapshot jsonb not null,
  status text not null default 'PENDING' check (status in ('PENDING','APPLIED','REJECTED')),
  requested_by uuid not null references public.users(id),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references public.users(id),
  reviewed_at timestamptz,
  review_note text,
  source_note_id uuid references public.supplier_delivery_notes(id) on delete restrict,
  destination_note_id uuid references public.supplier_delivery_notes(id) on delete restrict,
  correction_id uuid unique references public.supplier_receipt_allocations(id) on delete restrict,
  replacement_id uuid unique references public.supplier_receipt_allocations(id) on delete restrict,
  corrected_amount_cny numeric(18,2) check (corrected_amount_cny >= 0),
  overpayment_credit_cny numeric(18,2) not null default 0 check (overpayment_credit_cny >= 0)
);
create index supplier_source_change_pending_idx on public.supplier_receipt_source_change_requests(requested_at,id) where status='PENDING';
create index supplier_source_change_original_idx on public.supplier_receipt_source_change_requests(original_allocation_id,status);
create unique index supplier_source_change_one_pending_idx on public.supplier_receipt_source_change_requests(original_allocation_id) where status='PENDING';
alter table public.supplier_receipt_source_change_requests enable row level security;
revoke all on public.supplier_receipt_source_change_requests from public,anon,authenticated;

-- The pending physical return is not a financial credit. After finance posts
-- a negative receipt allocation, its quantity is no longer counted here.
create or replace function public.require_supplier_receipt_context()
returns trigger language plpgsql set search_path = '' as $$
declare allocated_total bigint; legacy_total integer; pending_returns bigint;
begin
  if new.received_quantity is distinct from old.received_quantity then
    select coalesce(b.quantity,0) into legacy_total
      from public.supplier_receipt_legacy_baselines b where b.stock_order_item_id=old.id;
    select coalesce(sum(a.quantity),0) into allocated_total
      from public.supplier_receipt_allocations a where a.stock_order_item_id=old.id;
    select coalesce(sum(l.quantity),0) into pending_returns
      from public.supplier_return_lines l
      join public.supplier_returns r on r.id=l.supplier_return_id
      where l.stock_order_item_id=old.id and r.status in ('PENDING','DISPUTED');
    if new.received_quantity <> coalesce(legacy_total,0)+allocated_total-pending_returns then
      raise exception '回货数量与供应商送货单及退货登记净数量不一致';
    end if;
  end if;
  return new;
end;
$$;

-- A return may turn an already-paid note into supplier credit. The old payment
-- remains real; this guard allows only the posted return amount of overpayment.
create or replace function public.assert_supplier_account_note_not_overpaid(p_delivery_note_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare due_cny numeric; paid_cny numeric; return_credit_cny numeric; source_change_credit_cny numeric;
begin
  if p_delivery_note_id is null or (
    not exists(select 1 from public.supplier_account_payment_allocations a
      where a.delivery_note_id=p_delivery_note_id and a.reversed_at is null)
    and not exists(select 1 from public.supplier_payments p
      where p.delivery_note_id=p_delivery_note_id)
  ) then return; end if;
  select coalesce(sum(a.amount_cny),0) into due_cny
    from public.supplier_receipt_allocations a where a.delivery_note_id=p_delivery_note_id;
  due_cny := due_cny+public.supplier_note_packaging_cny(p_delivery_note_id);
  select coalesce(sum(p.amount_cny),0) into paid_cny
    from public.supplier_payments p where p.delivery_note_id=p_delivery_note_id;
  paid_cny := paid_cny+public.supplier_note_account_allocated_cny(p_delivery_note_id);
  select coalesce(sum(l.amount_cny),0) into return_credit_cny
    from public.supplier_return_lines l
    join public.supplier_returns r on r.id=l.supplier_return_id
    where r.delivery_note_id=p_delivery_note_id
      and r.status in ('CREDITED','REVERSAL_REQUESTED','REVERSAL_APPROVED');
  select coalesce(sum(r.overpayment_credit_cny),0) into source_change_credit_cny
    from public.supplier_receipt_source_change_requests r
    where r.source_note_id=p_delivery_note_id and r.status='APPLIED';
  if paid_cny > due_cny+return_credit_cny+source_change_credit_cny then
    raise exception '送货单已分配付款高于可保留金额，请先由财务核对';
  end if;
end;
$$;

-- Paper verification concerns the original supplier paper, not subsequent
-- returned goods. Its fingerprint must remain current after an approved credit.
create or replace function app_private.supplier_note_paper_snapshot(p_note_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'supplier_id',n.supplier_id,'note_number',n.note_number,
    'document_date',n.document_date,'number_pending',n.number_pending,
    'merged_into_id',n.merged_into_id,'paper_total_cny',n.paper_total_cny,
    'allocations',coalesce((select jsonb_agg(jsonb_build_object(
      'id',a.id,'item_id',a.stock_order_item_id,'product',a.product_snapshot,
      'quantity',a.quantity,'unit_price_cny',a.purchase_unit_price_cny) order by a.id)
      from public.supplier_receipt_allocations a where a.delivery_note_id=n.id
        and a.return_reversal_of is null
        and not exists(select 1 from public.supplier_return_lines l
          where l.credit_allocation_id=a.id)),'[]'::jsonb),
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'id',att.id,'path',att.storage_path,'size',att.size_bytes) order by att.id)
      from public.attachments att where att.supplier_delivery_note_id=n.id
        and att.supplier_photo_superseded_at is null),'[]'::jsonb),
    'packaging_cny',public.supplier_note_packaging_cny(n.id),
    'packaging_entries',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'correction_id',c.id,'amount_cny',coalesce(c.revised_cny,e.amount_cny)) order by e.id)
      from public.stock_order_expense_entries e
      left join lateral (select ec.id,ec.revised_cny,ec.delivery_note_id
        from public.stock_order_expense_entry_corrections ec where ec.entry_id=e.id
        order by ec.created_at desc,ec.id desc limit 1) c on true
      where e.expense_type='PACKAGING' and coalesce(c.delivery_note_id,e.delivery_note_id)=n.id),'[]'::jsonb),
    'legacy_packaging',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'shipment_id',c.shipment_id,'amount_cny',c.revised_cny) order by c.id)
      from (select distinct on (shipment_id) id,shipment_id,delivery_note_id,revised_cny
        from public.stock_order_shipment_expense_corrections where expense_type='PACKAGING'
        order by shipment_id,created_at desc,id desc) c where c.delivery_note_id=n.id),'[]'::jsonb)
  ) from public.supplier_delivery_notes n where n.id=p_note_id;
$$;

create or replace function public.confirm_supplier_note_paper_verification(
  p_delivery_note_id uuid,p_paper_quantity integer,p_expected_updated_at timestamptz,
  p_acknowledged boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor public.users; note public.supplier_delivery_notes; snapshot jsonb;
  goods_cny numeric; packaging_cny numeric; received_quantity integer; photo_count integer;
  basis text; verification_id uuid;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('FINANCE','ADMIN')
    or not public.current_user_has_business_permission('supplier.reconciliation.manage')
    or not public.current_user_has_business_permission('supplier.documents.view') then
    raise exception '无纸单核对确认权限'; end if;
  if p_acknowledged is distinct from true or p_paper_quantity is null or p_paper_quantity<=0 then
    raise exception '请核对纸单照片上的产品、数量与金额并填写纸单数量'; end if;
  select * into note from public.supplier_delivery_notes where id=p_delivery_note_id for update;
  if note.id is null or note.updated_at is distinct from p_expected_updated_at then
    raise exception '送货单已变更，请刷新后重新核对'; end if;
  if note.number_pending or note.merged_into_id is not null or note.paper_total_cny is null then
    raise exception '请先补齐真实送货单号并登记纸单金额'; end if;
  select coalesce(sum(a.quantity),0),coalesce(sum(a.amount_cny),0)
    into received_quantity,goods_cny from public.supplier_receipt_allocations a
    where a.delivery_note_id=note.id and a.return_reversal_of is null
      and not exists(select 1 from public.supplier_return_lines l
        where l.credit_allocation_id=a.id);
  select count(*) into photo_count from public.attachments a
    where a.supplier_delivery_note_id=note.id and a.supplier_photo_superseded_at is null;
  if photo_count=0 then raise exception '请先上传送货单纸质照片'; end if;
  if received_quantity<=0 or p_paper_quantity<>received_quantity then
    raise exception '纸单产品总数量与原送货单回货数量不一致，请先核对来源'; end if;
  packaging_cny:=public.supplier_note_packaging_cny(note.id);
  if abs(note.paper_total_cny-goods_cny)<=0.005 then basis:='GOODS';
  elsif packaging_cny>0 and abs(note.paper_total_cny-goods_cny-packaging_cny)<=0.005 then
    basis:='GOODS_AND_PACKAGING';
  else raise exception '纸单金额与原产品货款或含包装费应付金额均不一致，请先核对差额'; end if;
  if app_private.supplier_note_paper_is_current(note.id) then
    raise exception '这张送货单已完成核对，无需重复确认'; end if;
  snapshot:=app_private.supplier_note_paper_snapshot(note.id);
  insert into app_private.supplier_note_paper_verifications(
    delivery_note_id,paper_quantity,amount_basis,snapshot,confirmed_by)
    values(note.id,p_paper_quantity,basis,snapshot,actor.id) returning id into verification_id;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_PAPER_VERIFIED','supplier_delivery_note',note.id,
      jsonb_build_object('verification_id',verification_id,'paper_quantity',p_paper_quantity,
        'paper_total_cny',note.paper_total_cny,'amount_basis',basis,'photo_count',photo_count));
  return jsonb_build_object('id',verification_id,'note_id',note.id,'verified',true);
end;
$$;

create function public.supplier_note_return_credit_cny(p_delivery_note_id uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.amount_cny),0)
    from public.supplier_return_lines l
    join public.supplier_returns r on r.id=l.supplier_return_id
    where r.delivery_note_id=p_delivery_note_id
      and r.status in ('CREDITED','REVERSAL_REQUESTED','REVERSAL_APPROVED');
$$;
revoke all on function public.supplier_note_return_credit_cny(uuid) from public,anon,authenticated;

-- The report's payable remains net of credited returns; paper comparison
-- instead uses the gross amount on the original photographed supplier note.
do $$
declare signature regprocedure; definition text;
  goods_marker text := 'abs(n.paper_total_cny - n.goods_allocated_cny)';
  total_marker text := 'abs(n.paper_total_cny - n.allocated_cny)';
begin
  foreach signature in array array[
    'public.supplier_reconciliation_report_checked(date,date,uuid,integer,integer,text,text)'::regprocedure,
    'public.supplier_reconciliation_report_search_checked(date,date,uuid,integer,integer,text,text,text)'::regprocedure
  ] loop
    definition:=pg_get_functiondef(signature);
    if strpos(definition,goods_marker)=0 or strpos(definition,total_marker)=0 then
      raise exception '纸单核对报表定义已变更，请人工复核退货抵扣'; end if;
    definition:=replace(definition,goods_marker,
      'abs(n.paper_total_cny - (n.goods_allocated_cny + public.supplier_note_return_credit_cny(n.id)))');
    definition:=replace(definition,total_marker,
      'abs(n.paper_total_cny - (n.allocated_cny + public.supplier_note_return_credit_cny(n.id)))');
    execute definition;
  end loop;
end;
$$;

-- Warehouse lookup exposes only purchase sources, never PI sales prices.
create function public.supplier_return_sources(p_supplier_id uuid,p_note_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor public.users; result jsonb;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.view')
    or not public.current_user_has_business_permission('stock.procurement.edit') then
    raise exception '无供应商退货查看权限'; end if;
  if not exists(select 1 from public.supplier_delivery_notes n
    where n.id=p_note_id and n.supplier_id=p_supplier_id and n.merged_into_id is null) then
    raise exception '供应商与送货单不匹配'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.stock_order_id,x.line_number,x.receipt_allocation_id),'[]'::jsonb)
    into result from (
    select a.id receipt_allocation_id,a.stock_order_item_id,i.stock_order_id,i.line_number,
      a.product_snapshot,a.purchase_unit_price_cny,a.quantity original_quantity,
      i.shipped_quantity,
      greatest(0,a.quantity
        +coalesce((select sum(c.quantity) from public.supplier_receipt_allocations c
          where c.correction_of=a.id),0)
        +coalesce((select sum(v.quantity) from public.supplier_receipt_allocations v
          join public.supplier_receipt_allocations c on c.id=v.return_reversal_of
          where c.correction_of=a.id),0)
        -coalesce((select sum(l.quantity) from public.supplier_return_lines l
          join public.supplier_returns r on r.id=l.supplier_return_id
          where l.receipt_allocation_id=a.id and r.status in ('PENDING','DISPUTED')),0)
      ) available_quantity
    from public.supplier_receipt_allocations a
    join public.stock_order_items i on i.id=a.stock_order_item_id
    where a.delivery_note_id=p_note_id and a.correction_of is null
      and a.return_reversal_of is null
  ) x;
  return result;
end;
$$;
revoke all on function public.supplier_return_sources(uuid,uuid) from public,anon;
grant execute on function public.supplier_return_sources(uuid,uuid) to authenticated;

create function public.record_supplier_return(
  p_request_id uuid,p_supplier_id uuid,p_note_id uuid,p_returned_on date,
  p_reason text,p_lines jsonb
) returns public.supplier_returns
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_returns; note public.supplier_delivery_notes;
  source public.supplier_receipt_allocations; item public.stock_order_items;
  stock public.stock_orders; row_data record; available integer; next_received integer;
  next_prepared integer; existing_lines jsonb; submitted_lines jsonb;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.manage')
    or not public.current_user_has_business_permission('stock.update')
    or not public.current_user_has_business_permission('stock.procurement.edit') then
    raise exception '无供应商实物退货登记权限'; end if;
  if p_request_id is null or p_returned_on is null or p_returned_on>current_date
    or char_length(btrim(coalesce(p_reason,''))) not between 4 and 1000
    or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 100 then
    raise exception '请填写退货日期、原因及1至100项退货产品'; end if;
  if exists(select 1 from jsonb_to_recordset(p_lines) x(receipt_allocation_id uuid,quantity integer)
    where x.receipt_allocation_id is null or x.quantity is null or x.quantity<=0)
    or (select count(*) from jsonb_array_elements(p_lines)) <>
      (select count(distinct x.receipt_allocation_id) from jsonb_to_recordset(p_lines)
        x(receipt_allocation_id uuid,quantity integer)) then
    raise exception '退货来源或数量不正确，同一来源请合并为一行'; end if;
  select * into result from public.supplier_returns where request_id=p_request_id;
  if result.id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('receipt_allocation_id',l.receipt_allocation_id,
      'quantity',l.quantity) order by l.receipt_allocation_id),'[]'::jsonb)
      into existing_lines from public.supplier_return_lines l where l.supplier_return_id=result.id;
    select coalesce(jsonb_agg(jsonb_build_object('receipt_allocation_id',x.receipt_allocation_id,
      'quantity',x.quantity) order by x.receipt_allocation_id),'[]'::jsonb)
      into submitted_lines from jsonb_to_recordset(p_lines)
        x(receipt_allocation_id uuid,quantity integer);
    if result.supplier_id<>p_supplier_id or result.delivery_note_id<>p_note_id
      or result.returned_on<>p_returned_on or result.reason<>btrim(p_reason)
      or existing_lines<>submitted_lines then
      raise exception '提交编号已被其他退货登记使用'; end if;
    return result;
  end if;
  -- Parent orders are locked in stable order, matching receipt/ship workflows.
  perform 1 from public.stock_orders s where s.id in (
    select distinct i.stock_order_id from jsonb_to_recordset(p_lines)
      x(receipt_allocation_id uuid,quantity integer)
      join public.supplier_receipt_allocations a on a.id=x.receipt_allocation_id
      join public.stock_order_items i on i.id=a.stock_order_item_id
  ) order by s.id for update;
  select * into note from public.supplier_delivery_notes
    where id=p_note_id and supplier_id=p_supplier_id and merged_into_id is null for update;
  if note.id is null or note.number_pending then
    raise exception '请选择已补齐真实单号的供应商送货单'; end if;
  if p_returned_on < note.document_date then
    raise exception '实际退货日期不能早于原送货单日期'; end if;
  insert into public.supplier_returns(request_id,supplier_id,delivery_note_id,returned_on,reason,recorded_by)
    values(p_request_id,p_supplier_id,p_note_id,p_returned_on,btrim(p_reason),actor.id)
    returning * into result;
  for row_data in select * from jsonb_to_recordset(p_lines)
    x(receipt_allocation_id uuid,quantity integer) order by receipt_allocation_id loop
    select * into source from public.supplier_receipt_allocations
      where id=row_data.receipt_allocation_id and delivery_note_id=p_note_id
        and correction_of is null and return_reversal_of is null for update;
    if source.id is null then raise exception '退货来源不属于所选送货单'; end if;
    select * into item from public.stock_order_items
      where id=source.stock_order_item_id for update;
    if item.shipped_quantity>0 then
      raise exception '第%项已有交货代数量，现有记录无法判定具体来源，须走交货代退货专用流程',item.line_number;
    end if;
    select source.quantity
      +coalesce((select sum(c.quantity) from public.supplier_receipt_allocations c
        where c.correction_of=source.id),0)
      +coalesce((select sum(v.quantity) from public.supplier_receipt_allocations v
        join public.supplier_receipt_allocations c on c.id=v.return_reversal_of
        where c.correction_of=source.id),0)
      -coalesce((select sum(l.quantity) from public.supplier_return_lines l
        join public.supplier_returns r on r.id=l.supplier_return_id
        where l.receipt_allocation_id=source.id and r.status in ('PENDING','DISPUTED')),0)
      into available;
    next_received:=item.received_quantity-row_data.quantity;
    if row_data.quantity>available or next_received<0 or next_received<item.shipped_quantity then
      raise exception '第%项退货数量超过该送货单来源剩余可退数量',item.line_number;
    end if;
    next_prepared:=least(item.prepared_quantity,next_received);
    insert into public.supplier_return_lines(supplier_return_id,receipt_allocation_id,
      stock_order_item_id,quantity,prepared_reduction,purchase_unit_price_cny)
      values(result.id,source.id,item.id,row_data.quantity,
        item.prepared_quantity-next_prepared,source.purchase_unit_price_cny);
    select * into stock from public.stock_orders where id=item.stock_order_id;
    perform public.correct_stock_item_progress(stock.id,
      jsonb_build_array(jsonb_build_object('item_id',item.id,
        'received_quantity',next_received,'prepared_quantity',next_prepared,
        'supplier_code',coalesce(item.warehouse_supplier_code,''))),
      stock.updated_at,left('退供应商：'||btrim(p_reason),1000));
  end loop;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_RETURN_RECORDED','supplier_return',result.id,
      jsonb_build_object('supplier_id',p_supplier_id,'delivery_note_id',p_note_id,
        'lines',p_lines,'reason',btrim(p_reason)));
  return result;
end;
$$;
revoke all on function public.record_supplier_return(uuid,uuid,uuid,date,text,jsonb) from public,anon;
grant execute on function public.record_supplier_return(uuid,uuid,uuid,date,text,jsonb) to authenticated;

create function public.review_supplier_return(p_return_id uuid,p_approve boolean,p_note text)
returns public.supplier_returns
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_returns; line public.supplier_return_lines;
  source public.supplier_receipt_allocations; credit_id uuid;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('FINANCE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.credit') then
    raise exception '无退货货款确认权限'; end if;
  if p_approve is null or char_length(btrim(coalesce(p_note,''))) not between 4 and 500 then
    raise exception '请填写财务核对依据（4至500字）'; end if;
  select * into result from public.supplier_returns where id=p_return_id for update;
  if result.id is null or result.status not in ('PENDING','DISPUTED') then
    raise exception '退货状态已变化，请刷新后重试'; end if;
  perform 1 from public.supplier_delivery_notes
    where id=result.delivery_note_id for update;
  if p_approve then
    update public.supplier_returns set status='CREDITED',reviewed_by=actor.id,
      reviewed_at=now(),review_note=nullif(btrim(p_note),'') where id=result.id;
    for line in select * from public.supplier_return_lines
      where supplier_return_id=result.id order by id for update loop
      select * into source from public.supplier_receipt_allocations
        where id=line.receipt_allocation_id for update;
      if source.delivery_note_id<>result.delivery_note_id
        or source.purchase_unit_price_cny<>line.purchase_unit_price_cny then
        raise exception '原送货单或采购价已变更，请先由仓库核对后再确认退货扣款'; end if;
      insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,
        product_snapshot,quantity,purchase_unit_price_cny,recorded_by,
        correction_of,correction_reason)
      values(result.delivery_note_id,line.stock_order_item_id,source.product_snapshot,
        -line.quantity,line.purchase_unit_price_cny,actor.id,source.id,
        '供应商退货 '||result.id::text||'：'||result.reason)
      returning id into credit_id;
      update public.supplier_return_lines set credit_allocation_id=credit_id where id=line.id;
    end loop;
  else
    update public.supplier_returns set status='DISPUTED',reviewed_by=actor.id,
      reviewed_at=now(),review_note=btrim(p_note) where id=result.id;
  end if;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,case when p_approve then 'SUPPLIER_RETURN_CREDITED'
      else 'SUPPLIER_RETURN_DISPUTED' end,'supplier_return',result.id,
      jsonb_build_object('note',p_note));
  select * into result from public.supplier_returns where id=p_return_id;
  return result;
end;
$$;
revoke all on function public.review_supplier_return(uuid,boolean,text) from public,anon;
grant execute on function public.review_supplier_return(uuid,boolean,text) to authenticated;

-- Before financial posting, warehouse can undo a mistaken physical return.
-- The original return remains visible as cancelled and is never deleted.
create function public.cancel_pending_supplier_return(p_return_id uuid,p_reason text)
returns public.supplier_returns
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_returns; line public.supplier_return_lines;
  item public.stock_order_items; stock public.stock_orders;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.manage')
    or not public.current_user_has_business_permission('stock.update')
    or not public.current_user_has_business_permission('stock.procurement.edit') then
    raise exception '无退货撤回权限'; end if;
  if char_length(btrim(coalesce(p_reason,''))) not between 4 and 1000 then
    raise exception '请填写撤回原因（4至1000字）'; end if;
  select * into result from public.supplier_returns where id=p_return_id for update;
  if result.id is null or result.status not in ('PENDING','DISPUTED') then
    raise exception '仅可撤回尚未确认货款的退货'; end if;
  perform 1 from public.stock_orders s where s.id in (
    select distinct i.stock_order_id from public.supplier_return_lines l
      join public.stock_order_items i on i.id=l.stock_order_item_id
      where l.supplier_return_id=result.id
  ) order by s.id for update;
  perform 1 from public.supplier_delivery_notes
    where id=result.delivery_note_id for update;
  for line in select * from public.supplier_return_lines
    where supplier_return_id=result.id order by stock_order_item_id,id loop
    select * into item from public.stock_order_items
      where id=line.stock_order_item_id for update;
    if item.shipped_quantity>0 or item.received_quantity+line.quantity>item.quantity then
      raise exception '第%项实物进度已变化，不能直接撤回；请先核对数量',item.line_number;
    end if;
  end loop;
  update public.supplier_returns set status='CANCELLED',reversed_by=actor.id,
    reversed_at=now(),reversal_reason=btrim(p_reason) where id=result.id;
  for line in select * from public.supplier_return_lines
    where supplier_return_id=result.id order by stock_order_item_id,id loop
    select * into item from public.stock_order_items where id=line.stock_order_item_id for update;
    select * into stock from public.stock_orders where id=item.stock_order_id;
    perform public.correct_stock_item_progress(stock.id,
      jsonb_build_array(jsonb_build_object('item_id',item.id,
        'received_quantity',item.received_quantity+line.quantity,
        'prepared_quantity',item.prepared_quantity+line.prepared_reduction,
        'supplier_code',coalesce(item.warehouse_supplier_code,''))),
      stock.updated_at,left('撤回退供应商登记：'||btrim(p_reason),1000));
  end loop;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_RETURN_CANCELLED','supplier_return',result.id,
      jsonb_build_object('reason',btrim(p_reason)));
  select * into result from public.supplier_returns where id=p_return_id;
  return result;
end;
$$;
revoke all on function public.cancel_pending_supplier_return(uuid,text) from public,anon;
grant execute on function public.cancel_pending_supplier_return(uuid,text) to authenticated;

-- Cancel and replacement are one transaction; an invalid replacement leaves
-- the original pending return and physical quantities untouched.
create function public.replace_pending_supplier_return(
  p_old_return_id uuid,p_request_id uuid,p_note_id uuid,p_returned_on date,
  p_reason text,p_lines jsonb
) returns public.supplier_returns
language plpgsql security definer set search_path = '' as $$
declare actor public.users; previous public.supplier_returns;
  replacement public.supplier_returns;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.manage')
    or not public.current_user_has_business_permission('stock.update')
    or not public.current_user_has_business_permission('stock.procurement.edit') then
    raise exception '无退货更正权限'; end if;
  select * into replacement from public.supplier_returns where request_id=p_request_id;
  if replacement.id is not null then
    if replacement.replaces_return_id is distinct from p_old_return_id then
      raise exception '提交编号已用于其他退货更正'; end if;
    return replacement;
  end if;
  select * into previous from public.supplier_returns where id=p_old_return_id for update;
  if previous.id is null or previous.status not in ('PENDING','DISPUTED') then
    raise exception '原退货已确认或撤回，不能直接修改'; end if;
  perform public.cancel_pending_supplier_return(previous.id,
    left('更正并重登：'||btrim(coalesce(p_reason,'')),1000));
  replacement:=public.record_supplier_return(p_request_id,previous.supplier_id,
    p_note_id,p_returned_on,p_reason,p_lines);
  update public.supplier_returns set replaces_return_id=previous.id
    where id=replacement.id returning * into replacement;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(auth.uid(),'SUPPLIER_RETURN_REPLACED','supplier_return',replacement.id,
      jsonb_build_object('previous_id',previous.id,'reason',p_reason));
  return replacement;
end;
$$;
revoke all on function public.replace_pending_supplier_return(uuid,uuid,uuid,date,text,jsonb)
  from public,anon;
grant execute on function public.replace_pending_supplier_return(uuid,uuid,uuid,date,text,jsonb)
  to authenticated;

create function public.request_supplier_return_reversal(p_return_id uuid,p_reason text)
returns public.supplier_returns
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_returns;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.manage')
    or not public.current_user_has_business_permission('stock.update')
    or not public.current_user_has_business_permission('stock.procurement.edit') then
    raise exception '无退货冲正申请权限'; end if;
  if char_length(btrim(coalesce(p_reason,''))) not between 4 and 1000 then
    raise exception '请填写冲正原因（4至1000字）'; end if;
  update public.supplier_returns set status='REVERSAL_REQUESTED',
    reversal_requested_by=actor.id,reversal_requested_at=now(),
    reversal_reason=btrim(p_reason)
    where id=p_return_id and status='CREDITED' returning * into result;
  if result.id is null then raise exception '仅可申请冲正已确认货款的退货'; end if;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_RETURN_REVERSAL_REQUESTED','supplier_return',result.id,
      jsonb_build_object('reason',btrim(p_reason)));
  return result;
end;
$$;
revoke all on function public.request_supplier_return_reversal(uuid,text) from public,anon;
grant execute on function public.request_supplier_return_reversal(uuid,text) to authenticated;

create function public.approve_supplier_return_reversal(p_return_id uuid,p_approve boolean,p_note text)
returns public.supplier_returns
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_returns;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('FINANCE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.credit') then
    raise exception '无退货冲正审批权限'; end if;
  if p_approve is null or char_length(btrim(coalesce(p_note,''))) not between 4 and 500 then
    raise exception '请填写冲正审批意见（4至500字）'; end if;
  update public.supplier_returns set status=case when p_approve then 'REVERSAL_APPROVED'
      else 'CREDITED' end,reviewed_by=actor.id,reviewed_at=now(),review_note=btrim(p_note)
    where id=p_return_id and (status='REVERSAL_REQUESTED'
      or (status='REVERSAL_APPROVED' and not p_approve)) returning * into result;
  if result.id is null then raise exception '冲正申请已处理，请刷新后重试'; end if;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,case when p_approve then 'SUPPLIER_RETURN_REVERSAL_APPROVED'
      else 'SUPPLIER_RETURN_REVERSAL_REJECTED' end,'supplier_return',result.id,
      jsonb_build_object('note',btrim(p_note)));
  return result;
end;
$$;
revoke all on function public.approve_supplier_return_reversal(uuid,boolean,text) from public,anon;
grant execute on function public.approve_supplier_return_reversal(uuid,boolean,text) to authenticated;

-- Warehouse completes a finance-approved reversal in one transaction: restore
-- the note payable by compensating allocation and restore physical quantities.
create function public.finalize_supplier_return_reversal(p_return_id uuid)
returns public.supplier_returns
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_returns; line public.supplier_return_lines;
  item public.stock_order_items; stock public.stock_orders;
  credit public.supplier_receipt_allocations; reversal_id uuid;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('suppliers.returns.manage')
    or not public.current_user_has_business_permission('stock.update')
    or not public.current_user_has_business_permission('stock.procurement.edit') then
    raise exception '无退货冲正执行权限'; end if;
  select * into result from public.supplier_returns where id=p_return_id for update;
  if result.id is null or result.status<>'REVERSAL_APPROVED' then
    raise exception '须先取得财务冲正审批'; end if;
  perform 1 from public.stock_orders s where s.id in (
    select distinct i.stock_order_id from public.supplier_return_lines l
      join public.stock_order_items i on i.id=l.stock_order_item_id
      where l.supplier_return_id=result.id
  ) order by s.id for update;
  perform 1 from public.supplier_delivery_notes where id=result.delivery_note_id for update;
  for line in select * from public.supplier_return_lines
    where supplier_return_id=result.id order by stock_order_item_id,id loop
    select * into item from public.stock_order_items where id=line.stock_order_item_id for update;
    if item.shipped_quantity>0 or item.received_quantity+line.quantity>item.quantity then
      raise exception '第%项实物进度已变化，无法安全冲正',item.line_number; end if;
  end loop;
  for line in select * from public.supplier_return_lines
    where supplier_return_id=result.id order by stock_order_item_id,id loop
    select * into credit from public.supplier_receipt_allocations
      where id=line.credit_allocation_id for update;
    insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,
      product_snapshot,quantity,purchase_unit_price_cny,recorded_by,
      return_reversal_of,correction_reason)
    values(result.delivery_note_id,line.stock_order_item_id,credit.product_snapshot,
      line.quantity,line.purchase_unit_price_cny,actor.id,credit.id,
      '退货冲正 '||result.id::text||'：'||result.reversal_reason)
    returning id into reversal_id;
    update public.supplier_return_lines set reversal_allocation_id=reversal_id where id=line.id;
    select * into item from public.stock_order_items where id=line.stock_order_item_id for update;
    select * into stock from public.stock_orders where id=item.stock_order_id;
    perform public.correct_stock_item_progress(stock.id,
      jsonb_build_array(jsonb_build_object('item_id',item.id,
        'received_quantity',item.received_quantity+line.quantity,
        'prepared_quantity',item.prepared_quantity+line.prepared_reduction,
        'supplier_code',coalesce(item.warehouse_supplier_code,''))),
      stock.updated_at,left('退货冲正：'||result.reversal_reason,1000));
  end loop;
  update public.supplier_returns set status='REVERSED',reversed_by=actor.id,
    reversed_at=now() where id=result.id returning * into result;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_RETURN_REVERSED','supplier_return',result.id,
      jsonb_build_object('reason',result.reversal_reason));
  return result;
end;
$$;
revoke all on function public.finalize_supplier_return_reversal(uuid) from public,anon;
grant execute on function public.finalize_supplier_return_reversal(uuid) to authenticated;

-- Once goods have been sorted, provenance can still be corrected without
-- changing physical quantities. Keep the original ledger entry and the
-- finance/verification guards of the existing source-correction workflow.
do $$
declare definition text;
begin
  definition:=pg_get_functiondef('public.correct_shipped_receipt_source(uuid,uuid,integer,uuid,text,date,timestamptz,text)'::regprocedure);
  if strpos(definition,'or line.shipped_quantity=0 then')=0 then
    raise exception '回货来源更正函数已变化，请人工核对理货阶段放开条件'; end if;
  definition:=replace(definition,'or line.shipped_quantity=0 then',
    'or (line.prepared_quantity=0 and line.shipped_quantity=0) then');
  definition:=replace(definition,'请选择本备货单已交货代产品的原始回货记录',
    '请选择本备货单已理货或已交货代产品的原始回货记录');
  execute definition;
end;
$$;

create function public.request_supplier_receipt_source_change(
  p_request_id uuid,p_stock_order_id uuid,p_allocation_id uuid,p_quantity integer,
  p_supplier_id uuid,p_note_number text,p_document_date date,
  p_expected_updated_at timestamptz,p_reason text
) returns public.supplier_receipt_source_change_requests
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_receipt_source_change_requests;
  stock public.stock_orders; original public.supplier_receipt_allocations;
  source_note public.supplier_delivery_notes; item public.stock_order_items;
  normalized_number text:=btrim(coalesce(p_note_number,'')); remaining integer;
  paid_cny numeric;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('WAREHOUSE','ADMIN')
    or not public.current_user_has_business_permission('stock.update')
    or not public.current_user_has_business_permission('stock.procurement.edit') then
    raise exception '无仓库回货来源更正权限'; end if;
  if p_request_id is null or p_stock_order_id is null or p_allocation_id is null
    or p_quantity is null or p_quantity<=0 or p_supplier_id is null
    or normalized_number='' or char_length(normalized_number)>100
    or left(normalized_number,11)='__PENDING__'
    or p_document_date is null or p_document_date>current_date
    or char_length(btrim(coalesce(p_reason,''))) not between 2 and 500 then
    raise exception '请填写有效的更正数量、供应商、真实送货单号、日期及原因'; end if;
  select * into result from public.supplier_receipt_source_change_requests
    where request_id=p_request_id;
  if result.id is not null then
    if result.stock_order_id<>p_stock_order_id or result.original_allocation_id<>p_allocation_id
      or result.quantity<>p_quantity or result.destination_supplier_id<>p_supplier_id
      or result.destination_note_number<>normalized_number
      or result.destination_document_date<>p_document_date
      or result.reason<>btrim(p_reason) or result.requested_by<>actor.id then
      raise exception '提交编号已被其他更正申请使用'; end if;
    return result;
  end if;
  select * into stock from public.stock_orders where id=p_stock_order_id for update;
  if stock.id is null or stock.archived_at is not null
    or stock.status in ('DRAFT','CANCELLED')
    or (not public.current_user_has_business_permission('stock.data_all')
      and stock.sales_user_id is distinct from actor.id) then
    raise exception '备货单不存在或无更正权限'; end if;
  if stock.updated_at is distinct from p_expected_updated_at then
    raise exception '备货单已变更，请刷新后重试'; end if;
  select * into original from public.supplier_receipt_allocations
    where id=p_allocation_id and correction_of is null and return_reversal_of is null for update;
  select * into item from public.stock_order_items
    where id=original.stock_order_item_id and stock_order_id=stock.id for update;
  if original.id is null or item.id is null
    or (item.prepared_quantity=0 and item.shipped_quantity=0) then
    raise exception '请选择已理货或已交货代产品的原始回货记录'; end if;
  select * into source_note from public.supplier_delivery_notes
    where id=original.delivery_note_id for update;
  if source_note.supplier_id=p_supplier_id
    and upper(btrim(source_note.note_number))=upper(normalized_number) then
    raise exception '更正后的来源与原来源相同'; end if;
  if not exists(select 1 from public.suppliers where id=p_supplier_id and is_active) then
    raise exception '请选择有效供应商'; end if;
  if exists(select 1 from public.supplier_delivery_notes n
    where n.supplier_id=p_supplier_id
      and upper(btrim(n.note_number))=upper(normalized_number)
      and (n.number_pending or n.document_date is distinct from p_document_date)) then
    raise exception '目标送货单日期不一致或仍待补号，请先核对'; end if;
  select original.quantity
    +coalesce((select sum(c.quantity) from public.supplier_receipt_allocations c
      where c.correction_of=original.id),0)
    +coalesce((select sum(v.quantity) from public.supplier_receipt_allocations v
      join public.supplier_receipt_allocations c on c.id=v.return_reversal_of
      where c.correction_of=original.id),0)
    -coalesce((select sum(l.quantity) from public.supplier_return_lines l
      join public.supplier_returns r on r.id=l.supplier_return_id
      where l.receipt_allocation_id=original.id
        and r.status in ('PENDING','DISPUTED')),0)
    into remaining;
  if p_quantity>remaining then raise exception '更正数量超过原来源剩余数量'; end if;
  select * into result from public.supplier_receipt_source_change_requests
    where original_allocation_id=original.id and status='PENDING' for update;
  if result.id is not null then
    if result.quantity=p_quantity and result.destination_supplier_id=p_supplier_id
      and result.destination_note_number=normalized_number
      and result.destination_document_date=p_document_date
      and result.reason=btrim(p_reason) and result.requested_by=actor.id then
      return result;
    end if;
    raise exception '这条回货来源已有待财务核对申请，请等待处理或联系财务驳回重填';
  end if;
  select coalesce((select sum(p.amount_cny) from public.supplier_payments p
      where p.delivery_note_id=source_note.id),0)
    +public.supplier_note_account_allocated_cny(source_note.id) into paid_cny;
  insert into public.supplier_receipt_source_change_requests(
    request_id,stock_order_id,original_allocation_id,quantity,
    destination_supplier_id,destination_note_number,destination_document_date,
    reason,expected_unit_price_cny,source_paid_cny,source_paper_snapshot,
    requested_by,source_note_id)
  values(p_request_id,stock.id,original.id,p_quantity,p_supplier_id,
    normalized_number,p_document_date,btrim(p_reason),original.purchase_unit_price_cny,
    paid_cny,app_private.supplier_note_paper_snapshot(source_note.id),actor.id,source_note.id)
  returning * into result;
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_RECEIPT_SOURCE_CHANGE_REQUESTED','stock_order',stock.id,
      jsonb_build_object('request_id',result.id,'allocation_id',original.id,
        'quantity',p_quantity,'destination_supplier_id',p_supplier_id,
        'destination_note_number',normalized_number,'reason',btrim(p_reason)));
  return result;
end;
$$;
revoke all on function public.request_supplier_receipt_source_change(uuid,uuid,uuid,integer,uuid,text,date,timestamptz,text) from public,anon;
grant execute on function public.request_supplier_receipt_source_change(uuid,uuid,uuid,integer,uuid,text,date,timestamptz,text) to authenticated;

create function public.review_supplier_receipt_source_change(
  p_change_id uuid,p_approve boolean,p_acknowledged boolean,p_review_note text
) returns public.supplier_receipt_source_change_requests
language plpgsql security definer set search_path = '' as $$
declare actor public.users; result public.supplier_receipt_source_change_requests;
  stock public.stock_orders; original public.supplier_receipt_allocations;
  source_note public.supplier_delivery_notes; destination_note public.supplier_delivery_notes;
  item public.stock_order_items; remaining integer; new_correction_id uuid; new_replacement_id uuid;
  paid_cny numeric; due_cny numeric; prior_credit_cny numeric; return_credit_cny numeric;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null or actor.role not in ('FINANCE','ADMIN')
    or not public.current_user_has_business_permission('supplier.reconciliation.manage')
    or not public.current_user_has_business_permission('supplier.documents.view') then
    raise exception '无财务回货来源更正审核权限'; end if;
  if p_approve is null or char_length(btrim(coalesce(p_review_note,''))) not between 2 and 500
    or (p_approve and p_acknowledged is distinct from true) then
    raise exception '请确认付款和纸单影响，并填写至少2字审核说明'; end if;
  select * into result from public.supplier_receipt_source_change_requests
    where id=p_change_id for update;
  if result.id is null or result.status<>'PENDING' then
    raise exception '更正申请不存在或已处理'; end if;
  if result.requested_by=actor.id then
    raise exception '来源更正须由另一位财务人员核对，不可自行审批'; end if;
  if not p_approve then
    update public.supplier_receipt_source_change_requests
      set status='REJECTED',reviewed_by=actor.id,reviewed_at=now(),
        review_note=btrim(p_review_note) where id=result.id returning * into result;
    insert into public.audit_logs(user_id,action,target_type,target_id,content)
      values(actor.id,'SUPPLIER_RECEIPT_SOURCE_CHANGE_REJECTED','stock_order',result.stock_order_id,
        jsonb_build_object('request_id',result.id,'note',btrim(p_review_note)));
    return result;
  end if;
  select * into stock from public.stock_orders where id=result.stock_order_id for update;
  if stock.id is null or stock.archived_at is not null or stock.status in ('DRAFT','CANCELLED') then
    raise exception '备货单已失效，不能执行来源更正'; end if;
  select * into original from public.supplier_receipt_allocations
    where id=result.original_allocation_id and correction_of is null and return_reversal_of is null for update;
  select * into item from public.stock_order_items
    where id=original.stock_order_item_id and stock_order_id=stock.id for update;
  if original.id is null or item.id is null
    or (item.prepared_quantity=0 and item.shipped_quantity=0) then
    raise exception '原回货记录或实物进度已变化，请仓库重新提交'; end if;
  select * into source_note from public.supplier_delivery_notes
    where id=original.delivery_note_id for update;
  if source_note.id is null or source_note.id is distinct from result.source_note_id then
    raise exception '原送货单已变化，请仓库重新提交'; end if;
  select coalesce((select sum(p.amount_cny) from public.supplier_payments p
      where p.delivery_note_id=source_note.id),0)
    +public.supplier_note_account_allocated_cny(source_note.id) into paid_cny;
  if original.purchase_unit_price_cny is distinct from result.expected_unit_price_cny
    or paid_cny is distinct from result.source_paid_cny
    or app_private.supplier_note_paper_snapshot(source_note.id)
      is distinct from result.source_paper_snapshot then
    raise exception '原送货单价格、纸单或付款已变化，请仓库重新提交并由财务复核'; end if;
  if not exists(select 1 from public.suppliers
    where id=result.destination_supplier_id and is_active) then
    raise exception '目标供应商已停用，请仓库重新提交'; end if;
  select original.quantity
    +coalesce((select sum(c.quantity) from public.supplier_receipt_allocations c
      where c.correction_of=original.id),0)
    +coalesce((select sum(v.quantity) from public.supplier_receipt_allocations v
      join public.supplier_receipt_allocations c on c.id=v.return_reversal_of
      where c.correction_of=original.id),0)
    -coalesce((select sum(l.quantity) from public.supplier_return_lines l
      join public.supplier_returns r on r.id=l.supplier_return_id
      where l.receipt_allocation_id=original.id
        and r.status in ('PENDING','DISPUTED')),0)
    into remaining;
  if result.quantity>remaining then
    raise exception '原来源剩余数量已变化，请仓库重新提交'; end if;
  insert into public.supplier_delivery_notes(supplier_id,note_number,document_date,created_by)
    values(result.destination_supplier_id,result.destination_note_number,
      result.destination_document_date,actor.id) on conflict do nothing;
  select * into destination_note from public.supplier_delivery_notes
    where supplier_id=result.destination_supplier_id
      and upper(btrim(note_number))=upper(btrim(result.destination_note_number)) for update;
  if destination_note.id is null or destination_note.number_pending
    or destination_note.document_date is distinct from result.destination_document_date then
    raise exception '目标送货单号或日期已变化，请仓库重新提交'; end if;
  if destination_note.id=source_note.id then
    raise exception '原来源与目标来源相同'; end if;
  insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,
    product_snapshot,quantity,purchase_unit_price_cny,recorded_by,
    correction_of,correction_reason)
    values(source_note.id,item.id,original.product_snapshot,-result.quantity,
      original.purchase_unit_price_cny,actor.id,original.id,
      '财务核准来源更正 '||result.id::text||'：'||result.reason)
    returning id into new_correction_id;
  insert into public.supplier_receipt_allocations(delivery_note_id,stock_order_item_id,
    product_snapshot,quantity,purchase_unit_price_cny,recorded_by)
    values(destination_note.id,item.id,original.product_snapshot,result.quantity,
      original.purchase_unit_price_cny,actor.id)
    returning id into new_replacement_id;
  select coalesce(sum(a.amount_cny),0) into due_cny
    from public.supplier_receipt_allocations a where a.delivery_note_id=source_note.id;
  due_cny := due_cny+public.supplier_note_packaging_cny(source_note.id);
  select coalesce(sum(p.amount_cny),0) into paid_cny
    from public.supplier_payments p where p.delivery_note_id=source_note.id;
  paid_cny := paid_cny+public.supplier_note_account_allocated_cny(source_note.id);
  select coalesce(sum(r.overpayment_credit_cny),0) into prior_credit_cny
    from public.supplier_receipt_source_change_requests r
    where r.source_note_id=source_note.id and r.status='APPLIED';
  select coalesce(sum(l.amount_cny),0) into return_credit_cny
    from public.supplier_return_lines l join public.supplier_returns r on r.id=l.supplier_return_id
    where r.delivery_note_id=source_note.id
      and r.status in ('CREDITED','REVERSAL_REQUESTED','REVERSAL_APPROVED');
  update public.supplier_receipt_source_change_requests
    set status='APPLIED',reviewed_by=actor.id,reviewed_at=now(),
      review_note=btrim(p_review_note),source_note_id=source_note.id,
      destination_note_id=destination_note.id,correction_id=new_correction_id,
      replacement_id=new_replacement_id,
      corrected_amount_cny=result.quantity*original.purchase_unit_price_cny,
      overpayment_credit_cny=least(result.quantity*original.purchase_unit_price_cny,
        greatest(0,paid_cny-due_cny-prior_credit_cny-return_credit_cny))
    where id=result.id returning * into result;
  update public.stock_orders set updated_at=now(),updated_by=actor.id where id=stock.id;
  perform public.assert_supplier_account_note_not_overpaid(source_note.id);
  perform public.assert_supplier_account_note_not_overpaid(destination_note.id);
  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_RECEIPT_SOURCE_CHANGE_APPLIED','stock_order',stock.id,
      jsonb_build_object('request_id',result.id,'source_note_id',source_note.id,
        'destination_note_id',destination_note.id,'quantity',result.quantity,
        'amount_cny',result.corrected_amount_cny,'correction_id',new_correction_id,
        'replacement_id',new_replacement_id,'review_note',btrim(p_review_note)));
  return result;
end;
$$;
revoke all on function public.review_supplier_receipt_source_change(uuid,boolean,boolean,text) from public,anon;
grant execute on function public.review_supplier_receipt_source_change(uuid,boolean,boolean,text) to authenticated;

commit;
