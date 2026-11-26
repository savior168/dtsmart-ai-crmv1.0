begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The void action belongs to the supplier reconciliation menu and is separately
-- configurable without granting warehouse document-upload permissions.
insert into public.role_permission_settings(role_code, permission_code, enabled)
values ('ADMIN','supplier.documents.void',true),
  ('FINANCE','supplier.documents.void',true)
on conflict (role_code, permission_code) do nothing;

-- Keep the database RPC authoritative and in sync with the permission catalog.
do $$
declare
  function_sql text;
  old_check text := 'not public.current_user_has_business_permission(''supplier.documents.manage'')';
  new_check text := 'not public.current_user_has_business_permission(''supplier.documents.void'')';
begin
  select pg_get_functiondef('public.void_supplier_delivery_note(uuid,timestamptz,text)'::regprocedure)
    into function_sql;
  if function_sql is null
    or position(old_check in function_sql) = 0
    or length(function_sql) - length(replace(function_sql, old_check, '')) <> length(old_check) then
    raise exception 'Unable to safely update supplier delivery note void permission guard';
  end if;
  execute replace(function_sql, old_check, new_check);
end;
$$;

commit;
