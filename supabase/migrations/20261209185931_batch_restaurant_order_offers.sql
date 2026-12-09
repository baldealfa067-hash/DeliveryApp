CREATE FUNCTION public.mark_restaurant_order_offers(
  p_order_id uuid, p_expected_items jsonb, p_offers jsonb, p_reason text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target public.orders%ROWTYPE;
  business uuid;
  selection record;
  item jsonb;
  item_quantity integer;
  menu_id uuid;
  snapshot public.order_items%ROWTYPE;
  has_snapshots boolean;
  revised_items jsonb;
  revised_total numeric;
  result jsonb;
BEGIN
  SELECT business_id INTO business FROM public.orders WHERE id = p_order_id;
  IF business IS NULL OR auth.uid() IS NULL
    OR NOT coalesce(public.has_restaurant_permission(business,'orders')
      OR public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Só podes marcar como oferta pedidos manuais em aberto e sem pagamento registado.';
  END IF;
  IF NOT coalesce(char_length(btrim(p_reason)) BETWEEN 1 AND 300,false) THEN
    RAISE EXCEPTION 'Indica o motivo da oferta.' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || business,0));
  SELECT * INTO target FROM public.orders WHERE id = p_order_id AND business_id = business FOR UPDATE;
  IF NOT FOUND OR target.source IS DISTINCT FROM 'manual'
    OR target.status NOT IN ('novo','confirmado','em_preparacao','pronto')
    OR target.payment_status IS DISTINCT FROM 'pendente'
    OR target.payment_proof_url IS NOT NULL OR target.payment_method = 'online' THEN
    RAISE EXCEPTION 'Só podes marcar como oferta pedidos manuais em aberto e sem pagamento registado.' USING ERRCODE='PT409';
  END IF;
  IF target.items IS DISTINCT FROM p_expected_items OR jsonb_typeof(target.items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Os artigos mudaram. Atualiza o pedido.' USING ERRCODE='PT409';
  END IF;

  IF p_offers IS NULL THEN
    UPDATE public.order_items SET unit_price_snapshot = 0 WHERE order_id = target.id;
    SELECT jsonb_agg(value || '{"price":0,"complimentary":true}'::jsonb ORDER BY ord)
      INTO revised_items FROM jsonb_array_elements(target.items) WITH ORDINALITY AS rows(value,ord);
  ELSE
    IF jsonb_typeof(p_offers) <> 'array' THEN
      RAISE EXCEPTION 'Quantidade de oferta inválida.' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(p_offers) NOT BETWEEN 1 AND jsonb_array_length(target.items)
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_offers) AS offer(value)
        WHERE NOT coalesce((value->>'item_index') ~ '^(0|[1-9][0-9]{0,8})$'
          AND (value->>'quantity') ~ '^[1-9][0-9]{0,9}$',false)
      ) OR (
        SELECT count(DISTINCT value->>'item_index') FROM jsonb_array_elements(p_offers) AS offer(value)
      ) <> jsonb_array_length(p_offers) THEN
      RAISE EXCEPTION 'Quantidade de oferta inválida.' USING ERRCODE='22023';
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.order_items WHERE order_id = target.id) INTO has_snapshots;
    FOR selection IN
      SELECT * FROM jsonb_to_recordset(p_offers) AS offer(item_index integer,quantity bigint) ORDER BY item_index
    LOOP
      item := target.items -> selection.item_index;
      item_quantity := (item->>'qty')::integer;
      IF NOT coalesce(selection.quantity BETWEEN 1 AND item_quantity,false) OR item @> '{"complimentary":true}' THEN
        RAISE EXCEPTION 'Quantidade de oferta inválida.' USING ERRCODE='22023';
      END IF;
      IF NOT has_snapshots THEN CONTINUE; END IF;

      menu_id := (item->>'menu_item_id')::uuid;
      SELECT oi.* INTO snapshot FROM public.order_items AS oi
      WHERE oi.order_id = target.id AND oi.name_snapshot = item->>'name'
        AND oi.qty = item_quantity AND oi.unit_price_snapshot = (item->>'price')::numeric
        AND (oi.menu_item_id IS NULL OR oi.menu_item_id = menu_id)
      ORDER BY oi.menu_item_id IS DISTINCT FROM menu_id, oi.id LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'O artigo deixou de estar disponível neste pedido.' USING ERRCODE='PT409';
      END IF;
      IF selection.quantity = item_quantity THEN
        UPDATE public.order_items SET unit_price_snapshot = 0 WHERE id = snapshot.id;
      ELSE
        UPDATE public.order_items SET qty = item_quantity-selection.quantity::integer WHERE id = snapshot.id;
        INSERT INTO public.order_items(order_id,menu_item_id,name_snapshot,unit_price_snapshot,qty)
        VALUES(target.id,snapshot.menu_item_id,snapshot.name_snapshot,0,selection.quantity::integer);
      END IF;
    END LOOP;

    WITH lines AS (
      SELECT value, ord, (value->>'qty')::integer AS qty, offer.quantity::integer AS offered
      FROM jsonb_array_elements(target.items) WITH ORDINALITY AS entry(value,ord)
      LEFT JOIN jsonb_to_recordset(p_offers) AS offer(item_index integer,quantity bigint) ON offer.item_index = ord-1
    ), revised AS (
      SELECT ord, CASE WHEN offered IS NULL THEN value
        WHEN offered = qty THEN value || '{"price":0,"complimentary":true}'::jsonb
        ELSE value || jsonb_build_object('qty',qty-offered) END AS value
      FROM lines
      UNION ALL
      SELECT ord+jsonb_array_length(target.items), value || jsonb_build_object('qty',offered,'price',0,'complimentary',true)
      FROM lines WHERE offered < qty
    )
    SELECT jsonb_agg(value ORDER BY ord) INTO revised_items FROM revised;
  END IF;

  SELECT coalesce(sum((value->>'price')::numeric * (value->>'qty')::integer),0)
  INTO revised_total FROM jsonb_array_elements(revised_items);
  UPDATE public.orders SET items = revised_items, total = revised_total, updated_at = now() WHERE id = target.id;

  IF p_offers IS NULL THEN
    INSERT INTO public.order_status_history (order_id,status,note,created_by)
    VALUES (target.id,target.status,'Pedido marcado como oferta · ' || btrim(p_reason),auth.uid());
  ELSE
    INSERT INTO public.order_status_history (order_id,status,note,created_by)
    SELECT target.id,target.status,
      'Artigo marcado como oferta: ' || offer.quantity || ' × ' || ((target.items->offer.item_index)->>'name') || ' · ' || btrim(p_reason),
      auth.uid()
    FROM jsonb_to_recordset(p_offers) AS offer(item_index integer,quantity bigint) ORDER BY offer.item_index;
  END IF;

  -- A oferta integral pode fechar o pedido através do trigger acima.
  SELECT jsonb_build_object('items',o.items,'total',o.total,'status',o.status,'updated_at',o.updated_at)
  INTO result FROM public.orders o WHERE o.id = target.id;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_restaurant_order_offers(uuid,jsonb,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_restaurant_order_offers(uuid,jsonb,jsonb,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_restaurant_order_offer(
  p_order_id uuid, p_expected_items jsonb, p_item_index integer, p_quantity integer, p_reason text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM public.mark_restaurant_order_offers(p_order_id,p_expected_items,
    CASE WHEN p_item_index IS NOT NULL THEN jsonb_build_array(jsonb_build_object('item_index',p_item_index,'quantity',p_quantity)) END,p_reason);
END;
$$;
