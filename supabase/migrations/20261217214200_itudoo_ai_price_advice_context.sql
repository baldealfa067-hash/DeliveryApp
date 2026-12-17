-- Private, read-only purchase evidence for one explicitly selected, directly
-- counted unit on the public menu. Does not infer packages, prices or recipes.
CREATE FUNCTION public.itudoo_ai_price_advice_context(p_business_id uuid, p_menu_item_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  today date := public.restaurant_business_day(now());
  menu record;
  product record;
  purchase record;
  qty numeric;
  subtotal numeric;
  safe_menu jsonb;
BEGIN
  IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
     OR NOT EXISTS (SELECT 1 FROM itudoo_ai_pilot_private.owners o
       WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_menu_item_id IS NULL THEN
    RAISE EXCEPTION 'Seleciona um artigo do menu' USING ERRCODE='22023';
  END IF;

  SELECT m.id,m.name,m.price,m.promotion_enabled,m.promotion_percent,
      m.promotion_starts_at,m.promotion_ends_at,m.track_stock INTO menu
  FROM public.menu_items m WHERE m.business_id=p_business_id AND m.id=p_menu_item_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status','no_item');
  END IF;
  safe_menu:=jsonb_build_object('id',menu.id,'name',menu.name,'price',menu.price,
    'promotion_enabled',menu.promotion_enabled,'promotion_percent',menu.promotion_percent,
    'promotion_starts_at',menu.promotion_starts_at,'promotion_ends_at',menu.promotion_ends_at);

  SELECT p.id,p.unit,p.kind,p.purchase_by_weight INTO product
  FROM public.restaurant_products p WHERE p.business_id=p_business_id AND p.menu_item_id=menu.id;
  -- The schema enforces exactly one linked product at most. The canonical
  -- purchase/sale paths add/debit one stock unit per direct sale quantity.
  IF NOT FOUND OR menu.track_stock IS DISTINCT FROM true OR product.kind<>'resale'
    OR product.unit<>'un' OR product.purchase_by_weight IS DISTINCT FROM false OR EXISTS (
      SELECT 1 FROM public.restaurant_recipe_ingredients r
      WHERE r.business_id=p_business_id AND r.menu_item_id=menu.id
    ) THEN
    RETURN jsonb_build_object('status','unit_unverified','menu',safe_menu);
  END IF;

  -- Pick the latest matching-product purchase first; do not hide a newer
  -- incompatible, free or ambiguous line and substitute an older cost.
  SELECT p.id,p.purchased_on,p.lines INTO purchase
  FROM public.restaurant_purchases p
  WHERE p.business_id=p_business_id AND p.purchased_on BETWEEN today-30 AND today
    AND to_jsonb(p)->>'historical_description' IS NULL
    AND p.lines @> jsonb_build_array(jsonb_build_object('product_id',product.id))
  ORDER BY p.purchased_on DESC,p.recorded_at DESC,p.id DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status','no_recent_cost','menu',safe_menu);
  END IF;
  IF jsonb_typeof(purchase.lines) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('status','cost_unverified','menu',safe_menu);
  END IF;
  WITH product_lines AS (
    SELECT
      CASE WHEN l->>'unit'='un' AND (l->>'kind' IS NULL OR l->>'kind'='resale')
            AND jsonb_typeof(l->'quantity')='number' AND jsonb_typeof(l->'subtotal')='number'
            AND NOT (l ? 'purchase_weight_kg') THEN (l->>'quantity')::numeric END AS qty,
      CASE WHEN jsonb_typeof(l->'subtotal')='number' THEN (l->>'subtotal')::numeric END AS subtotal
    FROM jsonb_array_elements(purchase.lines) l
    WHERE l->>'product_id'=product.id::text
  )
  SELECT sum(pl.qty),sum(pl.subtotal) INTO qty,subtotal
  FROM product_lines pl
  HAVING count(*)>0 AND bool_and(coalesce(
      pl.qty BETWEEN 1 AND 999999 AND pl.qty=trunc(pl.qty)
      AND pl.subtotal BETWEEN 1 AND 99999999 AND pl.subtotal=trunc(pl.subtotal),false));
  IF NOT FOUND OR subtotal>999999999 THEN
    RETURN jsonb_build_object('status','cost_unverified','menu',safe_menu);
  END IF;
  RETURN jsonb_build_object('status','ready','menu',safe_menu,
     'product_id',product.id,'sale_unit','un',
     'evidence',jsonb_build_object('purchaseId',purchase.id,'productId',product.id,
         'date',purchase.purchased_on,'unit','un','quantity',qty,'subtotalXof',subtotal));
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_price_advice_context(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_price_advice_context(uuid,uuid) TO authenticated;
