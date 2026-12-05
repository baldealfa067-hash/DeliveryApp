-- A product belongs to the private purchasing catalog. Menu items remain
-- the public selling catalog and retain their existing stock and pricing.
ALTER TABLE public.menu_items ADD CONSTRAINT menu_items_business_item_key UNIQUE (business_id, id);

CREATE TABLE public.restaurant_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120 AND name ~ '[^[:space:]]'),
  unit text NOT NULL CHECK (char_length(btrim(unit)) BETWEEN 1 AND 30 AND unit ~ '[^[:space:]]'),
  kind text NOT NULL CHECK (kind IN ('resale', 'ingredient', 'consumable')),
  menu_item_id uuid,
  UNIQUE (business_id, menu_item_id),
  CONSTRAINT restaurant_products_menu_fk FOREIGN KEY (business_id, menu_item_id)
    REFERENCES public.menu_items(business_id, id) ON DELETE SET NULL (menu_item_id)
);

CREATE INDEX restaurant_products_business_name_idx ON public.restaurant_products(business_id, name, id);

INSERT INTO public.restaurant_products (business_id, name, unit, kind, menu_item_id)
SELECT business_id, coalesce(nullif(left(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g'),120),''), id::text), 'un', 'resale', id
FROM public.menu_items WHERE business_id IS NOT NULL;

ALTER TABLE public.restaurant_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_products FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.restaurant_products TO authenticated;
GRANT UPDATE (name, unit, kind, menu_item_id) ON public.restaurant_products TO authenticated;
CREATE POLICY restaurant_owner_reads_products ON public.restaurant_products
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY restaurant_owner_creates_products ON public.restaurant_products
  FOR INSERT TO authenticated WITH CHECK (public.is_business_owner(business_id));
CREATE POLICY restaurant_owner_updates_products ON public.restaurant_products
  FOR UPDATE TO authenticated USING (public.is_business_owner(business_id))
  WITH CHECK (public.is_business_owner(business_id));
