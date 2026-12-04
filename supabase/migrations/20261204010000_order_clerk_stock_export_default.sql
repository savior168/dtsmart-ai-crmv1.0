-- Keep explicit administrator denials intact while enabling the missing default
-- for order clerks. Stock-order RLS still limits which records can be exported.
insert into public.role_permission_settings (role_code, permission_code, enabled)
values ('ORDER_CLERK', 'stock.export', true)
on conflict (role_code, permission_code) do nothing;
