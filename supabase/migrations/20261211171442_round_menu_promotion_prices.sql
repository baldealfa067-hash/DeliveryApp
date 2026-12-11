CREATE OR REPLACE FUNCTION public.calculate_menu_promotion_price(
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
      AND p_price > 0
      AND (p_starts_at IS NULL OR p_starts_at <= now())
      AND (p_ends_at IS NULL OR p_ends_at > now())
    THEN
      CASE
        WHEN round(p_price * (1 - p_percent / 100), 2) < 50
        THEN least(
          p_price,
          greatest(
            1,
            floor(round(p_price * (1 - p_percent / 100), 2))
          )
        )
        ELSE floor(
          round(p_price * (1 - p_percent / 100), 2) / 50
        ) * 50
      END
    ELSE p_price
  END;
$$;

REVOKE ALL ON FUNCTION public.calculate_menu_promotion_price(
  numeric, boolean, numeric, timestamptz, timestamptz
) FROM PUBLIC, anon, authenticated;

GRANT UPDATE (
  promotion_enabled,
  promotion_percent,
  promotion_starts_at,
  promotion_ends_at
)
ON TABLE public.menu_items
TO authenticated;
