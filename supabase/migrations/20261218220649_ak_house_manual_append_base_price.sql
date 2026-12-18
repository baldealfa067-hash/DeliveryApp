-- Keep the current append logic, authorizations, grants and accounting.
-- Ak House manual tickets use the same base price as its internal POS.
DO $migration$
DECLARE
  old_price constant text := $before$v_price := public.calculate_menu_promotion_price(
      v_menu.price,
      v_menu.promotion_enabled,
      v_menu.promotion_percent,
      v_menu.promotion_starts_at,
      v_menu.promotion_ends_at
    );$before$;
  new_price constant text := $after$IF v_order.source = 'manual'
       AND v_order.business_id = '68acd885-2cde-44c9-b174-2525a9091b7d'::uuid THEN
      v_price := v_menu.price;
    ELSE
      v_price := public.calculate_menu_promotion_price(
        v_menu.price,
        v_menu.promotion_enabled,
        v_menu.promotion_percent,
        v_menu.promotion_starts_at,
        v_menu.promotion_ends_at
      );
    END IF;$after$;
  body text := pg_get_functiondef('public.append_online_order_items(uuid,jsonb,numeric,numeric)'::regprocedure);
BEGIN
  IF strpos(body, old_price) = 0
     OR strpos(substr(body, strpos(body, old_price) + length(old_price)), old_price) > 0 THEN
    RAISE EXCEPTION 'Validação do código atual de preços falhou; publicação interrompida.';
  END IF;
  EXECUTE replace(body, old_price, new_price);
END;
$migration$;
