\set ON_ERROR_STOP on
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.actor_id',true),'')::uuid
$$;
create table public.users (id uuid primary key, role text, status text);
create table public.audit_logs (user_id uuid, action text, target_type text, target_id uuid, content jsonb);
create table public.role_permission_settings (role_code text, permission_code text,
  enabled boolean, primary key(role_code,permission_code));
create table public.pi_payment_accounts (id uuid primary key);
create table public.sales_orders (id uuid primary key, status text not null,
  currency text not null, total_amount numeric(14,2) not null);
create table public.stock_orders (id uuid primary key, sales_order_id uuid not null references public.sales_orders(id));
create table public.stock_order_items (id uuid primary key, stock_order_id uuid not null references public.stock_orders(id),
  line_number integer not null, quantity integer not null, shipped_quantity integer not null default 0,
  pi_amendment_cancelled_at timestamptz);
create table public.sales_order_items (id uuid primary key, sales_order_id uuid not null references public.sales_orders(id),
  line_number integer not null, unit_price numeric(14,2) not null,
  pi_amendment_cancelled_at timestamptz);

create function public.current_user_has_business_permission(p_permission text) returns boolean
language plpgsql as $$
declare parent_permission text;
begin
  parent_permission := case
    when p_permission like 'pi.rates.%' then 'pi.rates.view'
    when p_permission like 'suppliers.%' then 'suppliers.view'
    else p_permission end;
  return parent_permission is not null;
end $$;

create function public.record_stock_shipment(p_stock_order_id uuid,p_item_ids uuid[],
  p_expected_updated_at timestamptz,p_note text,p_packaging_cost_cny numeric,
  p_procurement_expenses_cny numeric,p_shipping_expenses_cny numeric)
returns public.stock_orders language sql as $$ select * from public.stock_orders where id=p_stock_order_id $$;

create function public.record_stock_shipment_quantities(
  p_stock_order_id uuid,p_lines jsonb,p_expected_updated_at timestamptz,p_note text,
  p_packaging_cost_cny numeric,p_procurement_expenses_cny numeric,p_shipping_expenses_cny numeric)
returns public.stock_orders language plpgsql as $$
declare target public.stock_orders;
begin
  select * into target from public.stock_orders where id=p_stock_order_id for update;
  if target.id is null then raise exception '备货单不存在'; end if;
  update public.stock_order_items i set shipped_quantity=i.shipped_quantity+(line.value->>'quantity')::integer
    from jsonb_array_elements(p_lines) line(value)
    where i.id=(line.value->>'item_id')::uuid and i.stock_order_id=p_stock_order_id;
  return target;
end $$;

insert into public.users(id,role,status) values
  ('00000000-0000-0000-0000-000000000001','ADMIN','ACTIVE'),
  ('00000000-0000-0000-0000-000000000002','WAREHOUSE','ACTIVE');
select set_config('test.actor_id','00000000-0000-0000-0000-000000000001',false);
insert into public.sales_orders(id,status,currency,total_amount) values
  ('10000000-0000-0000-0000-000000000001','WAITING_STOCK','USD',100);
insert into public.stock_orders(id,sales_order_id) values
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
insert into public.stock_order_items(id,stock_order_id,line_number,quantity) values
  ('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',1,10);
insert into public.sales_order_items(id,sales_order_id,line_number,unit_price) values
  ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',1,10);
