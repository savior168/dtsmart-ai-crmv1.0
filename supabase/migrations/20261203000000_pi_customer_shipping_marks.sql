begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.sales_orders add column shipping_mark text
  check (shipping_mark is null or (length(shipping_mark) <= 160 and shipping_mark !~ '[\r\n]'));
alter table public.customers add column shipping_marks text[] not null default '{}';

create function public.save_pi_shipping_mark(p_order_id uuid, p_fees jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare mark text; customer_id uuid;
begin
  mark := nullif(btrim(regexp_replace(coalesce(p_fees->>'shipping_mark', ''), '[[:space:]]+', ' ', 'g')), '');
  if mark is null then raise exception '请填写唛头'; end if;
  if mark is not null and length(mark) > 160 then raise exception '唛头最多160字'; end if;
  update public.sales_orders set shipping_mark = mark
    where id = p_order_id and confirmation_method = 'DIRECT_PI' and status = 'DRAFT'
    returning sales_orders.customer_id into customer_id;
  if customer_id is null then raise exception 'PI草稿不存在或不可修改唛头'; end if;
  if mark is not null then
    update public.customers c set shipping_marks = case
      when exists (select 1 from unnest(c.shipping_marks) old_mark where lower(old_mark) = lower(mark))
        then c.shipping_marks
      else array_append(c.shipping_marks, mark)
    end where c.id = customer_id;
  end if;
end $$;
revoke all on function public.save_pi_shipping_mark(uuid,jsonb) from public, anon, authenticated;

do $$
declare definition text; updated text;
begin
  definition := pg_get_functiondef('public.apply_direct_pi_fees(uuid,jsonb)'::regprocedure);
  updated := replace(definition, '  return result;',
    '  perform public.save_pi_shipping_mark(p_order_id, p_fees);' || chr(10) || '  return result;');
  if updated = definition then raise exception 'PI费用保存函数结构已变化，请人工核对唛头迁移'; end if;
  execute updated;
end $$;

commit;
