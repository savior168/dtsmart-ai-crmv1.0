begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Soft void preserves the delivery note, receipt ledger, paper snapshots,
-- attachments and audit history. Existing rows are not rewritten.
alter table public.supplier_delivery_notes
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references public.users(id),
  add column if not exists void_reason text;

create function app_private.reject_voided_supplier_note_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  field_name text;
  reference_id uuid;
  void_time timestamptz;
begin
  for field_name in select unnest(tg_argv) loop
    reference_id := nullif(to_jsonb(new)->>field_name, '')::uuid;
    if reference_id is not null then
      select n.voided_at into void_time
      from public.supplier_delivery_notes n
      where n.id = reference_id
      for key share;
      if void_time is not null then
        raise exception '送货单已作废，不能再登记或修改关联业务记录'
          using errcode = '23514';
      end if;
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function app_private.reject_voided_supplier_note_reference() from public, anon, authenticated;

do $$
declare
  item record;
  trigger_name text;
begin
  for item in select * from (values
    ('public','supplier_receipt_allocations','delivery_note_id'),
    ('public','supplier_payments','delivery_note_id'),
    ('public','supplier_returns','delivery_note_id'),
    ('public','supplier_account_payment_allocations','delivery_note_id'),
    ('public','stock_order_expense_entries','delivery_note_id'),
    ('public','stock_order_expense_entry_corrections','delivery_note_id'),
    ('public','stock_order_shipment_expense_corrections','delivery_note_id'),
    ('public','supplier_delivery_note_corrections','delivery_note_id'),
    ('public','supplier_delivery_note_merges','target_note_id'),\n    ('public','supplier_delivery_note_merges','pending_note_id'),\n    ('app_private','supplier_note_paper_verifications','delivery_note_id'),
    ('public','supplier_receipt_source_change_requests','source_note_id'),
    ('public','supplier_receipt_source_change_requests','destination_note_id'),
    ('public','attachments','supplier_delivery_note_id')
  ) as refs(schema_name,table_name,column_name) loop
    trigger_name := 'guard_voided_supplier_note_' || item.table_name || '_' || item.column_name;
    execute format('drop trigger if exists %I on %I.%I',trigger_name,item.schema_name,item.table_name);
    execute format('create trigger %I before insert or update of %I on %I.%I for each row execute function app_private.reject_voided_supplier_note_reference(%L)',
      trigger_name,item.column_name,item.schema_name,item.table_name,item.column_name);
  end loop;
end;
$$;

create function app_private.prevent_voided_supplier_note_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.voided_at is not null then
    raise exception '已作废送货单为只读历史记录，不能再修改'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function app_private.prevent_voided_supplier_note_update() from public, anon, authenticated;
create trigger supplier_delivery_note_voided_read_only
  before update on public.supplier_delivery_notes
  for each row execute function app_private.prevent_voided_supplier_note_update();

create function public.void_supplier_delivery_note(
  p_delivery_note_id uuid,
  p_expected_updated_at timestamptz,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor public.users;
  note public.supplier_delivery_notes;
  net_quantity bigint;
  net_amount numeric;
  has_paper_history boolean;
begin
  select * into actor from public.users where id=auth.uid() and status='ACTIVE';
  if actor.id is null
    or not public.current_user_has_business_permission('supplier.documents.manage')
    or not public.current_user_has_business_permission('supplier.documents.view') then
    raise exception '无作废送货单权限'; end if;
  if p_reason is null or length(btrim(p_reason)) < 5 or length(btrim(p_reason)) > 500 then
    raise exception '作废原因需填写5至500字'; end if;

  select * into note from public.supplier_delivery_notes
    where id=p_delivery_note_id for update;
  if note.id is null then raise exception '送货单不存在'; end if;
  if note.updated_at is distinct from p_expected_updated_at then
    raise exception '送货单已变更，请刷新后再操作'; end if;
  if note.voided_at is not null then raise exception '该送货单已作废'; end if;
  if note.number_pending or note.merged_into_id is not null then
    raise exception '待补号或已合并送货单不能作废，请先完成单据整理'; end if;

  select coalesce(sum(a.quantity),0), coalesce(sum(a.amount_cny),0)
    into net_quantity,net_amount
    from public.supplier_receipt_allocations a
    where a.delivery_note_id=note.id;
  if net_quantity <> 0 or abs(net_amount) > 0.005 then
    raise exception '仍有有效回货数量或金额，请先按来源更正/退货流程处理后再作废'; end if;

  if exists(select 1 from public.supplier_payments p where p.delivery_note_id=note.id)
    or exists(select 1 from public.supplier_account_payment_allocations a where a.delivery_note_id=note.id)
    or exists(select 1 from public.supplier_returns r where r.delivery_note_id=note.id)
    or exists(select 1 from public.stock_order_expense_entries e where e.delivery_note_id=note.id)
    or exists(select 1 from public.stock_order_expense_entry_corrections c where c.delivery_note_id=note.id)
    or exists(select 1 from public.stock_order_shipment_expense_corrections c where c.delivery_note_id=note.id)
    or exists(select 1 from public.supplier_delivery_note_corrections c where c.delivery_note_id=note.id)
    or exists(select 1 from public.supplier_delivery_note_merges m where m.target_note_id=note.id or m.pending_note_id=note.id)
    or exists(select 1 from public.supplier_receipt_source_change_requests r
      where (r.source_note_id=note.id or r.destination_note_id=note.id)
        and r.status in ('PENDING','REVIEW_PENDING','FINANCE_REVIEW')) then
    raise exception '送货单已有付款、退货、费用、更正或待处理来源申请等下游记录，不能作废'; end if;

  select note.paper_total_cny is not null or exists(
    select 1 from app_private.supplier_note_paper_verifications v
    where v.delivery_note_id=note.id
  ) into has_paper_history;
  if has_paper_history
    and (not public.current_user_has_business_permission('supplier.reconciliation.manage')
      or not public.current_user_has_business_permission('supplier.reconciliation.view')) then
    raise exception '此单有纸单金额或财务核对历史，需具备供应商对账管理权限方可作废'; end if;

  update public.supplier_delivery_notes
    set voided_at=clock_timestamp(),voided_by=actor.id,
        void_reason=btrim(p_reason),updated_at=clock_timestamp()
    where id=note.id;

  insert into public.audit_logs(user_id,action,target_type,target_id,content)
    values(actor.id,'SUPPLIER_DELIVERY_NOTE_VOIDED','supplier_delivery_note',note.id,
      jsonb_build_object('note_number',note.note_number,'supplier_id',note.supplier_id,
        'net_quantity',net_quantity,'net_amount_cny',net_amount,
        'had_paper_history',has_paper_history,'reason',btrim(p_reason)));
  return jsonb_build_object('id',note.id,'voided',true,'voided_at',clock_timestamp(),
    'reason',btrim(p_reason));
end;
$$;
revoke all on function public.void_supplier_delivery_note(uuid,timestamptz,text) from public,anon;
grant execute on function public.void_supplier_delivery_note(uuid,timestamptz,text) to authenticated;

commit;
