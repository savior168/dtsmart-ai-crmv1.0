begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Keep the built-in Warehouse/Finance defaults in role_permission_settings,
-- but allow administrators to delegate these dedicated actions to other
-- roles/users. Every definer RPC below still requires its explicit business
-- permission; only the redundant hard-coded role whitelist is removed.
do $$
declare
  signature text;
  definition text;
  role_guard text;
  replacement_guard text := 'actor.id is null';
  warehouse_signatures text[] := array[
    'public.supplier_return_sources(uuid,uuid)',
    'public.record_supplier_return(uuid,uuid,uuid,date,text,jsonb)',
    'public.cancel_pending_supplier_return(uuid,text)',
    'public.replace_pending_supplier_return(uuid,uuid,uuid,date,text,jsonb)',
    'public.request_supplier_return_reversal(uuid,text)',
    'public.finalize_supplier_return_reversal(uuid)'
  ];
  finance_signatures text[] := array[
    'public.review_supplier_return(uuid,boolean,text)',
    'public.approve_supplier_return_reversal(uuid,boolean,text)'
  ];
begin
  foreach signature in array warehouse_signatures loop
    role_guard := 'actor.id is null or actor.role not in (''WAREHOUSE'',''ADMIN'')';
    definition := pg_get_functiondef(signature::regprocedure);
    if strpos(definition, role_guard) = 0
      or strpos(definition, 'current_user_has_business_permission(') = 0 then
      raise exception '供应商退货 RPC 权限定义已变化，请人工复核：%', signature;
    end if;
    definition := replace(definition, role_guard, replacement_guard);
    execute definition;
  end loop;

  foreach signature in array finance_signatures loop
    role_guard := 'actor.id is null or actor.role not in (''FINANCE'',''ADMIN'')';
    definition := pg_get_functiondef(signature::regprocedure);
    if strpos(definition, role_guard) = 0
      or strpos(definition, 'current_user_has_business_permission(') = 0 then
      raise exception '供应商退货 RPC 权限定义已变化，请人工复核：%', signature;
    end if;
    definition := replace(definition, role_guard, replacement_guard);
    execute definition;
  end loop;
end;
$$;

commit;
