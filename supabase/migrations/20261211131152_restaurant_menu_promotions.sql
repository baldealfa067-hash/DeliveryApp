
ALTER TABLE public.menu_items
  ADD COLUMN promotion_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN promotion_percent numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN promotion_starts_at timestamptz,
  ADD COLUMN promotion_ends_at timestamptz;

ALTER TABLE public.menu_items
  ADD CONSTRAINT menu_items_promotion_percent_check
  CHECK (promotion_percent >= 0 AND promotion_percent <= 99),

  ADD CONSTRAINT menu_items_active_promotion_check
  CHECK (
    NOT promotion_enabled
    OR promotion_percent >= 1
  ),

  ADD CONSTRAINT menu_items_promotion_dates_check
  CHECK (
    promotion_starts_at IS NULL
    OR promotion_ends_at IS NULL
    OR promotion_ends_at > promotion_starts_at
  );


CREATE FUNCTION public.calculate_menu_promotion_price(
  p_price numeric,
  p_enabled boolean,
  p_percent numeric,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_enabled = true
      AND p_percent BETWEEN 1 AND 99
      AND (p_starts_at IS NULL OR p_starts_at <= now())
      AND (p_ends_at IS NULL OR p_ends_at > now())
    THEN round(p_price * (1 - p_percent / 100), 2)
    ELSE p_price
  END;
$$;

REVOKE ALL ON FUNCTION public.calculate_menu_promotion_price(
  numeric, boolean, numeric, timestamptz, timestamptz
) FROM PUBLIC, anon, authenticated;


DO $migration$
DECLARE
  signature constant text :=
    'public.create_order_core(uuid,uuid,text,text,jsonb,numeric,text,text,text,text,double precision,double precision,text,text,text,uuid)';

  definition text := pg_get_functiondef(signature::regprocedure);

  old_price constant text := 'mi.name, mi.price, mi.is_available';

  new_price constant text := 'mi.name, public.calculate_menu_promotion_price(
    mi.price,
    mi.promotion_enabled,
    mi.promotion_percent,
    mi.promotion_starts_at,
    mi.promotion_ends_at
  ), mi.is_available';

BEGIN
  IF (
    length(definition) -
    length(replace(definition, old_price, ''))
  ) / length(old_price) <> 2 THEN
    RAISE EXCEPTION 'Unexpected checkout definition';
  END IF;

  EXECUTE replace(definition, old_price, new_price);
END;
$migration$;
