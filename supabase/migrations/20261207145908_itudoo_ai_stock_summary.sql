CREATE OR REPLACE FUNCTION public.itudoo_ai_stock_summary(
  p_business_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  report jsonb;
  movements jsonb;
BEGIN
  -- Acesso exclusivo ao proprietario.
  IF auth.uid() IS NULL
    OR NOT coalesce(
      public.is_business_owner(p_business_id), false
    )
  THEN
    RAISE EXCEPTION 'Acesso negado'
      USING ERRCODE = '42501';
  END IF;

  -- Unifica inventario e menu sem duplicar produtos.
  WITH products AS (
    SELECT
      p.name,
      p.kind,
      p.unit,
      p.average_unit_cost AS unit_cost,

      CASE
        WHEN m.track_stock THEN true
        ELSE p.track_inventory
      END AS tracked,

      CASE
        WHEN m.track_stock THEN m.stock_qty::numeric
        WHEN p.track_inventory THEN p.inventory_qty
        ELSE NULL
      END AS quantity,

      CASE
        WHEN m.track_stock THEN 'menu'
        WHEN p.track_inventory THEN 'inventory'
        ELSE 'untracked'
      END AS stock_source

    FROM public.restaurant_products p
    LEFT JOIN public.menu_items m
      ON m.id = p.menu_item_id
      AND m.business_id = p.business_id
    WHERE p.business_id = p_business_id

    UNION ALL

    SELECT
      m.name,
      'menu_only'::text,
      'unit'::text,
      NULL::numeric,
      m.track_stock,
      CASE
        WHEN m.track_stock THEN m.stock_qty::numeric
        ELSE NULL
      END,
      CASE
        WHEN m.track_stock THEN 'menu'
        ELSE 'untracked'
      END
    FROM public.menu_items m
    WHERE m.business_id = p_business_id
      AND NOT EXISTS (
        SELECT 1
        FROM public.restaurant_products p
        WHERE p.business_id = p_business_id
          AND p.menu_item_id = m.id
      )
  )

  SELECT jsonb_build_object(
    'currency', 'XOF',
    'timezone', 'Africa/Bissau',
    'generated_at', now(),

    'total_products', count(*),

    'tracked_products', count(*) FILTER (
      WHERE tracked
    ),

    'untracked_products', count(*) FILTER (
      WHERE NOT tracked
    ),

    'in_stock_products', count(*) FILTER (
      WHERE tracked AND quantity > 0
    ),

    'out_of_stock_products', count(*) FILTER (
      WHERE tracked AND quantity = 0
    ),

    'unknown_quantity_products', count(*) FILTER (
      WHERE tracked AND quantity IS NULL
    ),

    'tracking_coverage_percent',
      CASE WHEN count(*) > 0 THEN
        round(
          count(*) FILTER (WHERE tracked)::numeric
          / count(*) * 100, 2
        )
        ELSE NULL
      END,

    'products_with_known_cost', count(*) FILTER (
      WHERE unit_cost IS NOT NULL
    ),

    'tracked_products_without_cost', count(*) FILTER (
      WHERE tracked AND unit_cost IS NULL
    ),

    'known_inventory_value', sum(quantity * unit_cost)
      FILTER (
        WHERE tracked
          AND quantity IS NOT NULL
          AND unit_cost IS NOT NULL
      ),

    'complete_inventory_value_available',
      count(*) > 0
      AND count(*) FILTER (
        WHERE NOT tracked
          OR quantity IS NULL
          OR (quantity > 0 AND unit_cost IS NULL)
      ) = 0,

    'low_stock_threshold_available', false,

    'by_kind', (
      SELECT coalesce(
        jsonb_agg(to_jsonb(k) ORDER BY k.kind),
        '[]'::jsonb
      )
      FROM (
        SELECT
          kind,
          count(*) AS total,
          count(*) FILTER (
            WHERE tracked
          ) AS tracked,
          count(*) FILTER (
            WHERE tracked AND quantity = 0
          ) AS out_of_stock
        FROM products
        GROUP BY kind
      ) k
    ),

    'out_of_stock_items', (
      SELECT coalesce(
        jsonb_agg(to_jsonb(s) ORDER BY s.name),
        '[]'::jsonb
      )
      FROM (
        SELECT name, kind, unit, quantity
        FROM products
        WHERE tracked AND quantity = 0
        ORDER BY name
        LIMIT 100
      ) s
    ),

    'tracked_stock_items', (
      SELECT coalesce(
        jsonb_agg(to_jsonb(s) ORDER BY s.name),
        '[]'::jsonb
      )
      FROM (
        SELECT
          name,
          kind,
          unit,
          quantity,
          unit_cost,
          stock_source
        FROM products
        WHERE tracked
        ORDER BY name
        LIMIT 100
      ) s
    ),

    'item_list_limit', 100,
    'tracked_list_truncated',
      count(*) FILTER (WHERE tracked) > 100,

    'out_of_stock_list_truncated',
      count(*) FILTER (
        WHERE tracked AND quantity = 0
      ) > 100

  )
  INTO report
  FROM products;

  -- Movimentos registados nos ultimos 30 dias.
  SELECT jsonb_build_object(
    'period_start', now() - interval '30 days',
    'period_end', now(),

    'movement_count', count(*),

    'incoming_movements', count(*) FILTER (
      WHERE m.delta > 0
    ),

    'outgoing_movements', count(*) FILTER (
      WHERE m.delta < 0
    ),

    'has_movement_history', count(*) > 0,

    'source', 'restaurant_inventory_movements'
  )
  INTO movements
  FROM public.restaurant_inventory_movements m
  JOIN public.restaurant_products p
    ON p.id = m.product_id
    AND p.business_id = m.business_id
  WHERE m.business_id = p_business_id
    AND m.recorded_at >= now() - interval '30 days'
    AND m.recorded_at <= now();

  RETURN report || jsonb_build_object(
    'inventory_movements', movements,
    'automatic_restock_prediction_available', false,
    'source', 'restaurant_products_and_menu_items'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.itudoo_ai_stock_summary(
  uuid
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.itudoo_ai_stock_summary(
  uuid
) TO authenticated;
