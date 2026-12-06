ALTER TABLE public.restaurant_suppliers
  ADD COLUMN orange_money_phone text
    CHECK (orange_money_phone IS NULL OR char_length(btrim(orange_money_phone)) BETWEEN 1 AND 40);

GRANT INSERT (orange_money_phone), UPDATE (orange_money_phone)
  ON public.restaurant_suppliers TO authenticated;
