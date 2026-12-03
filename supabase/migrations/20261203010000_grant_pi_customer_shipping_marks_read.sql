-- Customer columns use explicit grants; the PI customer picker reads this new field.
-- Existing customer SELECT policies still restrict which rows are visible.
grant select (shipping_marks) on table public.customers to authenticated;
