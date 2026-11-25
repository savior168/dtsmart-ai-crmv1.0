begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Keep unchanged optional text equivalent whether an older browser sends an
-- empty string or a newer browser preserves SQL NULL. Real nonblank changes,
-- quantity changes, and deletion of shipped rows remain protected.
-- Preserve the existing authorization and atomic apply logic.
do $$
declare
  definition text;
  changed text;
  old_fragment text;
  new_fragment text;
begin
  definition := pg_get_functiondef('public.request_direct_pi_amendment(uuid,integer,jsonb,text)'::regprocedure);
  old_fragment := $fragment$proposed.description,proposed.description_zh,proposed.preparation_requirement,
      proposed.internal_note,proposed.quantity,proposed.unit_price_cny,
      proposed.estimated_unit_cost_cny) is distinct from
      row(line.item_name,line.brand,line.model,line.quality,line.description,
      line.description_zh,line.preparation_requirement,line.internal_note,$fragment$;
  new_fragment := $fragment$coalesce(proposed.description,''),coalesce(proposed.description_zh,''),coalesce(proposed.preparation_requirement,''),
      coalesce(proposed.internal_note,''),proposed.quantity,proposed.unit_price_cny,
      proposed.estimated_unit_cost_cny) is distinct from
      row(line.item_name,line.brand,line.model,line.quality,coalesce(line.description,''),
      coalesce(line.description_zh,''),coalesce(line.preparation_requirement,''),coalesce(line.internal_note,''),$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then
    raise exception 'PI amendment request nullable-field guard drifted';
  end if;
  definition := changed;
  if regexp_count(definition, 'quality text,description text,') <> 3 then
    raise exception 'PI amendment request product field declarations drifted';
  end if;
  definition := replace(definition, 'quality text,description text,',
    'quality text,quality_en text,description text,description_en text,');
  old_fragment := $fragment$proposed.quality,
      coalesce(proposed.description,''),coalesce(proposed.description_zh,''),$fragment$;
  new_fragment := $fragment$proposed.quality,coalesce(proposed.quality_en,''),
      coalesce(proposed.description,''),coalesce(proposed.description_en,''),coalesce(proposed.description_zh,''),$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then raise exception 'PI amendment request English field comparison drifted'; end if;
  definition := changed;
  old_fragment := $fragment$line.quality,coalesce(line.description,''),
      coalesce(line.description_zh,''),$fragment$;
  new_fragment := $fragment$line.quality,coalesce(line.quality_en,''),coalesce(line.description,''),
      coalesce(line.description_en,''),coalesce(line.description_zh,''),$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then raise exception 'PI amendment request original English fields drifted'; end if;
  definition := changed;
  old_fragment := $fragment$format('PI %s 的创建人已申请变更；涉及 %s 项原产品，请先核对变更与实物。',
      target.order_number,cardinality(affected))$fragment$;
  new_fragment := $fragment$format('PI %s / 备货单 %s：新增 %s 项、变更原产品 %s 项；请核对变更及实物。',
      coalesce(nullif(target.warehouse_reference_number,''),target.order_number),
      stock.stock_number,
      (select count(*) from jsonb_to_recordset(p_items) as new_line(id uuid)
        where not exists (select 1 from public.sales_order_items old_line
          where old_line.id=new_line.id and old_line.sales_order_id=target.id
            and old_line.pi_amendment_cancelled_at is null)),
      cardinality(affected))$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then
    raise exception 'PI amendment request notification definition drifted';
  end if;
  execute changed;

  definition := pg_get_functiondef('public.decide_direct_pi_amendment(uuid,boolean,text)'::regprocedure);
  old_fragment := $fragment$candidate.description,candidate.description_zh,candidate.preparation_requirement,
          candidate.internal_note,candidate.quantity,candidate.unit_price_cny,
          candidate.estimated_unit_cost_cny) is distinct from
          row(old_line.item_name,old_line.brand,old_line.model,old_line.quality,
          old_line.description,old_line.description_zh,old_line.preparation_requirement,
          old_line.internal_note,old_line.quantity,old_line.unit_price_cny,$fragment$;
  new_fragment := $fragment$coalesce(candidate.description,''),coalesce(candidate.description_zh,''),coalesce(candidate.preparation_requirement,''),
          coalesce(candidate.internal_note,''),candidate.quantity,candidate.unit_price_cny,
          candidate.estimated_unit_cost_cny) is distinct from
          row(old_line.item_name,old_line.brand,old_line.model,old_line.quality,
          coalesce(old_line.description,''),coalesce(old_line.description_zh,''),coalesce(old_line.preparation_requirement,''),
          coalesce(old_line.internal_note,''),old_line.quantity,old_line.unit_price_cny,$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then
    raise exception 'PI amendment decision nullable-field guard drifted';
  end if;
  definition := changed;
  if regexp_count(definition, 'quality text,description text,') <> 2 then
    raise exception 'PI amendment decision product field declarations drifted';
  end if;
  definition := replace(definition, 'quality text,description text,',
    'quality text,quality_en text,description text,description_en text,');
  old_fragment := $fragment$candidate.quality,
          coalesce(candidate.description,''),coalesce(candidate.description_zh,''),$fragment$;
  new_fragment := $fragment$candidate.quality,coalesce(candidate.quality_en,''),
          coalesce(candidate.description,''),coalesce(candidate.description_en,''),coalesce(candidate.description_zh,''),$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then raise exception 'PI amendment decision English field comparison drifted'; end if;
  definition := changed;
  old_fragment := $fragment$old_line.quality,
          coalesce(old_line.description,''),coalesce(old_line.description_zh,''),$fragment$;
  new_fragment := $fragment$old_line.quality,coalesce(old_line.quality_en,''),
          coalesce(old_line.description,''),coalesce(old_line.description_en,''),coalesce(old_line.description_zh,''),$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then raise exception 'PI amendment decision original English fields drifted'; end if;
  definition := changed;
  old_fragment := $fragment$update public.sales_order_items set item_name=btrim(candidate.item_name),
          brand=btrim(candidate.brand),model=btrim(candidate.model),quality=btrim(candidate.quality),
          description=coalesce(candidate.description,''),description_zh=btrim(candidate.description_zh),$fragment$;
  new_fragment := $fragment$update public.sales_order_items set item_name=btrim(candidate.item_name),
          brand=btrim(candidate.brand),model=btrim(candidate.model),quality=btrim(candidate.quality),
          quality_en=nullif(btrim(coalesce(candidate.quality_en,'')),''),
          description=coalesce(candidate.description,''),
          description_en=nullif(btrim(coalesce(candidate.description_en,'')),''),
          description_zh=btrim(candidate.description_zh),$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then raise exception 'PI amendment decision existing PI English fields drifted'; end if;
  definition := changed;
  old_fragment := $fragment$quality,description,description_zh,quantity,unit_price,unit_price_cny,$fragment$;
  new_fragment := $fragment$quality,quality_en,description,description_en,description_zh,quantity,unit_price,unit_price_cny,$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then raise exception 'PI amendment decision new PI English columns drifted'; end if;
  definition := changed;
  old_fragment := $fragment$values(candidate.id,target.id,next_line,btrim(candidate.item_name),btrim(candidate.brand),
        btrim(candidate.model),btrim(candidate.quality),coalesce(candidate.description,''),
        btrim(candidate.description_zh),candidate.quantity,$fragment$;
  new_fragment := $fragment$values(candidate.id,target.id,next_line,btrim(candidate.item_name),btrim(candidate.brand),
        btrim(candidate.model),btrim(candidate.quality),
        nullif(btrim(coalesce(candidate.quality_en,'')),''),coalesce(candidate.description,''),
        nullif(btrim(coalesce(candidate.description_en,'')),''),
        btrim(candidate.description_zh),candidate.quantity,$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then raise exception 'PI amendment decision new PI English values drifted'; end if;
  definition := changed;
  old_fragment := $fragment$format('PI %s 的变更%s。%s',target.order_number,
      case when p_approve then '已生效' else '未生效' end,
      coalesce(nullif(btrim(p_reason),''),''))$fragment$;
  new_fragment := $fragment$format('PI %s / 备货单 %s 的变更%s。%s',
      coalesce(nullif(target.warehouse_reference_number,''),target.order_number),
      stock.stock_number,
      case when p_approve then '已生效并同步备货单' else '未生效' end,
      coalesce(nullif(btrim(p_reason),''),''))$fragment$;
  changed := replace(definition, old_fragment, new_fragment);
  if changed = definition then
    raise exception 'PI amendment decision notification definition drifted';
  end if;
  execute changed;

  definition := pg_get_functiondef('public.validate_pi_amendment_line_physical_state()'::regprocedure);
  changed := replace(definition, 'candidate.quality_en', 'coalesce(candidate.quality_en,'''')');
  changed := replace(changed, 'old_line.quality_en', 'coalesce(old_line.quality_en,'''')');
  changed := replace(changed, 'candidate.description_en', 'coalesce(candidate.description_en,'''')');
  changed := replace(changed, 'old_line.description_en', 'coalesce(old_line.description_en,'''')');
  changed := replace(changed, 'candidate.description,', 'coalesce(candidate.description,''''),');
  changed := replace(changed, 'old_line.description,', 'coalesce(old_line.description,''''),');
  changed := replace(changed, 'candidate.description_zh,', 'coalesce(candidate.description_zh,''''),');
  changed := replace(changed, 'old_line.description_zh,', 'coalesce(old_line.description_zh,''''),');
  changed := replace(changed, 'candidate.preparation_requirement', 'coalesce(candidate.preparation_requirement,'''')');
  changed := replace(changed, 'old_line.preparation_requirement', 'coalesce(old_line.preparation_requirement,'''')');
  changed := replace(changed, 'candidate.internal_note', 'coalesce(candidate.internal_note,'''')');
  changed := replace(changed, 'old_line.internal_note', 'coalesce(old_line.internal_note,'''')');
  if changed = definition then
    raise exception 'PI amendment physical-state nullable-field guard drifted';
  end if;
  execute changed;
end;
$$;

commit;
