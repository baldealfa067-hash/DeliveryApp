CREATE FUNCTION public.reduce_manual_order_item(
  p_order_id uuid, p_expected_items jsonb, p_item_index integer, p_reason text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target public.orders%ROWTYPE;
  item jsonb;
  snapshot public.order_items%ROWTYPE;
  reason text := btrim(p_reason);
  old_qty integer;
  new_items jsonb;
  new_stock integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(public.has_restaurant_permission(target.business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF target.source IS DISTINCT FROM 'manual' OR target.consumption_option NOT IN ('para_levar','comer_no_local')
    OR target.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
    OR target.payment_status IS DISTINCT FROM 'pendente' OR target.payment_proof_url IS NOT NULL
    OR target.payment_method = 'online'
    OR EXISTS (SELECT 1 FROM public.restaurant_receipt_orders WHERE order_id = target.id) THEN
    RAISE EXCEPTION 'Só podes reduzir artigos de pedidos manuais em aberto e por pagar.';
  END IF;
  IF reason IS NULL OR char_length(reason) NOT BETWEEN 1 AND 300 OR reason !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'Indica uma justificação para reduzir a quantidade.';
  END IF;
  IF target.items IS DISTINCT FROM p_expected_items OR jsonb_typeof(target.items) IS DISTINCT FROM 'array'
    OR p_item_index IS NULL OR p_item_index < 0 OR p_item_index >= jsonb_array_length(target.items) THEN
    RAISE EXCEPTION 'Os artigos mudaram. Atualiza o pedido.' USING ERRCODE = 'PT409';
  END IF;
  item := target.items->p_item_index;
  old_qty := (item->>'qty')::integer;
  IF old_qty = 1 AND jsonb_array_length(target.items) = 1 THEN
    RAISE EXCEPTION 'O pedido tem de manter pelo menos um artigo.';
  END IF;

  SELECT oi.* INTO snapshot FROM public.order_items AS oi
  WHERE oi.order_id = target.id AND oi.qty = old_qty AND oi.name_snapshot = item->>'name'
    AND oi.unit_price_snapshot = (item->>'price')::numeric AND oi.stock_returned_at IS NULL
    AND (oi.menu_item_id IS NULL OR oi.menu_item_id = (item->>'menu_item_id')::uuid)
  ORDER BY (oi.menu_item_id IS NULL), oi.id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Não foi possível encontrar o artigo neste pedido.'; END IF;

  IF old_qty = 1 THEN
    DELETE FROM public.order_items WHERE id = snapshot.id;
    new_items := target.items - p_item_index;
  ELSE
    UPDATE public.order_items SET qty = old_qty - 1 WHERE id = snapshot.id;
    new_items := jsonb_set(target.items, ARRAY[p_item_index::text,'qty'], to_jsonb(old_qty - 1));
  END IF;

  UPDATE public.menu_items AS menu
    SET stock_qty = menu.stock_qty + 1
    WHERE menu.id = snapshot.menu_item_id AND menu.business_id = target.business_id
      AND menu.track_stock AND menu.stock_qty IS NOT NULL
      AND (SELECT sum(a.delta) FROM public.stock_adjustments AS a
        WHERE a.order_id = target.id AND a.menu_item_id = menu.id) < 0
    RETURNING menu.stock_qty INTO new_stock;
  IF FOUND THEN
    INSERT INTO public.stock_adjustments(menu_item_id,order_id,delta,qty_antes,qty_depois,motivo,created_by)
      VALUES(snapshot.menu_item_id,target.id,1,new_stock-1,new_stock,'Redução de artigo: ' || reason,auth.uid());
  END IF;

  UPDATE public.orders SET items = new_items, updated_at = now(),
    total = (SELECT coalesce(sum((row->>'qty')::integer * (row->>'price')::numeric),0)
      FROM jsonb_array_elements(new_items) AS items(row))
    WHERE id = target.id;
  INSERT INTO public.order_status_history(order_id,status,note,created_by)
    VALUES(target.id,target.status,format('%s: %s → %s. Motivo: %s',item->>'name',old_qty,old_qty-1,reason),auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.reduce_manual_order_item(uuid,jsonb,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reduce_manual_order_item(uuid,jsonb,integer,text) TO authenticated;
