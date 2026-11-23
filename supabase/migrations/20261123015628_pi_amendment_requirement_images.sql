-- Keep staged requirement images on the amendment until warehouse approval.
-- Applied to DTS production as pi_amendment_requirement_images (20261123015628).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.pi_amendment_requests
  add column requirement_image_count integer not null default 0,
  add column requirement_images_ready boolean not null default true;
alter table public.pi_amendment_requests
  add constraint pi_amendment_requirement_image_count_check
  check (requirement_image_count between 0 and 1500);

alter table public.attachments
  add column pi_amendment_request_id uuid references public.pi_amendment_requests(id) on delete restrict,
  add column pi_amendment_item_id uuid;
create index attachments_pi_amendment_requirement_idx
  on public.attachments(pi_amendment_request_id, pi_amendment_item_id)
  where pi_amendment_request_id is not null;

create function public.prepare_pi_amendment_requirement_images()
returns trigger language plpgsql set search_path = '' as $$
declare
  image_total integer;
begin
  if new.proposed_items is null or jsonb_typeof(new.proposed_items) <> 'array' then
    raise exception 'PI变更产品清单无效';
  end if;
  select coalesce(sum((item->>'requirement_image_count')::integer), 0)
    into image_total
  from jsonb_array_elements(new.proposed_items) item
  where item ? 'requirement_image_count';
  if image_total < 0 or image_total > 1500 or exists (
    select 1 from jsonb_array_elements(new.proposed_items) item
    where item ? 'requirement_image_count'
      and ((item->>'requirement_image_count')::integer not between 0 and 3
        or exists(select 1 from public.sales_order_items i
          where i.id=(item->>'id')::uuid and i.sales_order_id=new.sales_order_id))
  ) then
    raise exception '仅新增产品项可上传理货图片，每项最多3张';
  end if;
  new.requirement_image_count := image_total;
  new.requirement_images_ready := image_total = 0;
  return new;
end;
$$;
create trigger prepare_pi_amendment_requirement_images
before insert on public.pi_amendment_requests
for each row execute function public.prepare_pi_amendment_requirement_images();
revoke all on function public.prepare_pi_amendment_requirement_images() from public, anon, authenticated;

create function public.check_pi_amendment_image_insert()
returns trigger language plpgsql set search_path = '' as $$
declare
  request_row public.pi_amendment_requests;
  expected_count integer;
  actual_count integer;
begin
  if new.kind <> 'PI_AMENDMENT_REQUIREMENT' then return new; end if;
  select * into request_row from public.pi_amendment_requests
    where id=new.pi_amendment_request_id for update;
  if request_row.id is null or request_row.status <> 'PENDING'
    or request_row.requirement_images_ready
    or new.sales_order_id is distinct from request_row.sales_order_id then
    raise exception '变更申请不可再上传理货图片';
  end if;
  select coalesce((item->>'requirement_image_count')::integer, 0) into expected_count
    from jsonb_array_elements(request_row.proposed_items) item
    where item->>'id'=new.pi_amendment_item_id::text;
  if expected_count is null or expected_count not between 1 and 3 then
    raise exception '理货图片未关联新增产品项';
  end if;
  select count(*) into actual_count from public.attachments a
    where a.pi_amendment_request_id=request_row.id
      and a.pi_amendment_item_id=new.pi_amendment_item_id
      and a.kind='PI_AMENDMENT_REQUIREMENT';
  if actual_count >= expected_count then raise exception '该产品项理货图片已上传完毕'; end if;
  return new;
end;
$$;
create trigger check_pi_amendment_image_insert
before insert on public.attachments
for each row execute function public.check_pi_amendment_image_insert();
revoke all on function public.check_pi_amendment_image_insert() from public, anon, authenticated;

create function public.check_pi_amendment_requirement_images()
returns trigger language plpgsql set search_path = '' as $$
declare
  actual_count integer;
  expected_line jsonb;
begin
  if new.requirement_images_ready and not old.requirement_images_ready then
    select count(*) into actual_count from public.attachments a
    where a.pi_amendment_request_id=new.id and a.kind='PI_AMENDMENT_REQUIREMENT';
    if actual_count <> new.requirement_image_count then
      raise exception '变更申请的理货图片未全部上传，请重试';
    end if;
    for expected_line in select value from jsonb_array_elements(new.proposed_items) value loop
      if coalesce((expected_line->>'requirement_image_count')::integer, 0) <> (
        select count(*) from public.attachments a
        where a.pi_amendment_request_id=new.id
          and a.pi_amendment_item_id=(expected_line->>'id')::uuid
          and a.kind='PI_AMENDMENT_REQUIREMENT'
      ) then raise exception '新增产品的理货图片数量不一致，请重试'; end if;
    end loop;
  end if;
  if new.status='APPLIED' and old.status is distinct from 'APPLIED' then
    if not new.requirement_images_ready then
      raise exception '理货要求图片尚未上传完毕，不能确认变更';
    end if;
    update public.attachments a set
      kind='PI_LINE_REQUIREMENT',
      sales_order_item_id=i.id,
      pi_line_number_snapshot=i.line_number,
      pi_product_label_snapshot=concat_ws(' · ', i.item_name, i.brand, i.model, i.quality)
    from public.sales_order_items i
    where a.pi_amendment_request_id=new.id
      and a.pi_amendment_item_id=i.id
      and i.sales_order_id=new.sales_order_id
      and a.kind='PI_AMENDMENT_REQUIREMENT';
    get diagnostics actual_count = row_count;
    if actual_count <> new.requirement_image_count then
      raise exception '新增产品与理货图片关联不完整，变更已回滚';
    end if;
  end if;
  return new;
end;
$$;
create trigger check_pi_amendment_requirement_images
after update on public.pi_amendment_requests
for each row execute function public.check_pi_amendment_requirement_images();
revoke all on function public.check_pi_amendment_requirement_images() from public, anon, authenticated;

commit;
