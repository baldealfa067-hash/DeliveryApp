ALTER TABLE public.restaurant_products ADD COLUMN spending_category text
  CHECK (spending_category IN ('kitchen', 'bar', 'maintenance', 'utilities', 'other'));

GRANT INSERT (spending_category), UPDATE (spending_category)
  ON TABLE public.restaurant_products TO authenticated;
