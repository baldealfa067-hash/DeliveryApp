CREATE FUNCTION public.mark_restaurant_order_offer(p_order_id uuid, p_expected_items jsonb, p_item_index integer, p_quantity integer, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target public.orders%ROWTYPE;
  item jsonb;
  snapshot public.order_items%ROWTYPE;
  business uuid;
  item_quantity integer;
  free_item jsonb;
  revised_items jsonb;
  revised_total numeric;
BEGIN
  SELECT business_id INTO business FROM public.orders WHERE id = p_order_id;
  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || business,0));
  SELECT * INTO target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL
    OR NOT coalesce(public.has_restaurant_permission(target.business_id,'orders')
      OR public.has_role(auth.uid(),'admin'),false)
    OR NOT coalesce(char_length(btrim(p_reason)) BETWEEN 1 AND 300,false)
    OR target.source IS DISTINCT FROM 'manual'
    OR target.status NOT IN ('novo','confirmado','em_preparacao','pronto')
    OR target.payment_status IS DISTINCT FROM 'pendente'
    OR target.payment_proof_url IS NOT NULL
    OR target.payment_method = 'online' THEN
    RAISE EXCEPTION 'Só podes marcar como oferta pedidos manuais em aberto e sem pagamento registado.';
  END IF;
  IF target.items IS DISTINCT FROM p_expected_items OR jsonb_typeof(target.items) <> 'array'
    OR p_item_index < 0 OR p_item_index >= jsonb_array_length(target.items) THEN
    RAISE EXCEPTION 'Os artigos mudaram. Atualiza o pedido.';
  END IF;

  IF p_item_index IS NULL THEN
    UPDATE public.order_items SET unit_price_snapshot = 0 WHERE order_id = target.id;
    SELECT jsonb_agg(value || '{"price":0,"complimentary":true}'::jsonb ORDER BY ord)
      INTO revised_items FROM jsonb_array_elements(target.items) WITH ORDINALITY AS rows(value,ord);
  ELSE
    item := target.items -> p_item_index;
    item_quantity := (item->>'qty')::integer;
    IF NOT coalesce(p_quantity BETWEEN 1 AND item_quantity,false) OR item @> '{"complimentary":true}' THEN
      RAISE EXCEPTION 'Quantidade de oferta inválida.' USING ERRCODE='22023';
    END IF;
    SELECT oi.* INTO snapshot FROM public.order_items AS oi
    WHERE oi.order_id = target.id AND oi.name_snapshot = item->>'name'
      AND oi.qty = item_quantity AND oi.unit_price_snapshot = (item->>'price')::numeric
      AND (oi.menu_item_id IS NULL OR oi.menu_item_id = (item->>'menu_item_id')::uuid)
    ORDER BY oi.id LIMIT 1;
    IF NOT FOUND AND EXISTS (SELECT 1 FROM public.order_items WHERE order_id = target.id) THEN
      RAISE EXCEPTION 'O artigo deixou de estar disponível neste pedido.';
    END IF;
    free_item := item || jsonb_build_object('qty',p_quantity,'price',0,'complimentary',true);
    IF p_quantity = item_quantity THEN
      UPDATE public.order_items SET unit_price_snapshot = 0 WHERE id = snapshot.id;
      revised_items := jsonb_set(target.items, ARRAY[p_item_index::text], free_item);
    ELSE
      IF snapshot.id IS NOT NULL THEN
        UPDATE public.order_items SET qty = item_quantity-p_quantity WHERE id = snapshot.id;
        INSERT INTO public.order_items(order_id,menu_item_id,name_snapshot,unit_price_snapshot,qty)
        VALUES(target.id,snapshot.menu_item_id,snapshot.name_snapshot,0,p_quantity);
      END IF;
      revised_items := jsonb_set(target.items,ARRAY[p_item_index::text,'qty'],to_jsonb(item_quantity-p_quantity))
        || jsonb_build_array(free_item);
    END IF;
  END IF;

  SELECT coalesce(sum((value->>'price')::numeric * (value->>'qty')::integer),0)
  INTO revised_total FROM jsonb_array_elements(revised_items);
  UPDATE public.orders SET items = revised_items, total = revised_total WHERE id = target.id;
  INSERT INTO public.order_status_history (order_id,status,note,created_by)
    VALUES (target.id,target.status,
      CASE WHEN p_item_index IS NULL THEN 'Pedido marcado como oferta'
        ELSE 'Artigo marcado como oferta: ' || p_quantity || ' × ' || (item->>'name') END
      || ' · ' || btrim(p_reason),auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.mark_restaurant_order_offer(uuid,jsonb,integer,integer,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_restaurant_order_offer(uuid,jsonb,integer,integer,text) TO authenticated;

CREATE FUNCTION public.get_restaurant_credit_order_numbers(p_business_id uuid, p_credit_ids uuid[])
RETURNS TABLE(credit_id uuid, order_numbers integer[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.id, array_agg(o.order_number::integer ORDER BY o.order_number)
  FROM public.restaurant_customer_credit c
  JOIN public.restaurant_customer_credit_orders link ON link.credit_id=c.id
  JOIN public.orders o ON o.id=link.order_id AND o.business_id=c.business_id
  WHERE c.business_id=p_business_id AND c.id=ANY(p_credit_ids)
    AND auth.uid() IS NOT NULL AND public.has_restaurant_permission(p_business_id,'orders')
  GROUP BY c.id;
$$;

CREATE FUNCTION public.get_restaurant_credit_sales_total(p_business_id uuid, p_from date, p_until date, p_all boolean)
RETURNS TABLE(sold numeric, received numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(sum(c.total),0), coalesce(sum(c.paid_amount),0)
  FROM public.restaurant_customer_credit c
  WHERE c.business_id=p_business_id AND p_until-p_from BETWEEN 1 AND 31
    AND auth.uid() IS NOT NULL
    AND public.has_restaurant_permission(p_business_id,CASE WHEN p_all THEN 'finance' ELSE 'orders' END)
    AND (p_all OR c.recorded_by=auth.uid())
    AND c.recorded_at >= greatest(public.restaurant_business_day_start(p_from),
      coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id),'-infinity'::timestamptz))
    AND c.recorded_at < public.restaurant_business_day_start(p_until);
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_credit_order_numbers(uuid,uuid[]),
  public.get_restaurant_credit_sales_total(uuid,date,date,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_restaurant_credit_order_numbers(uuid,uuid[]),
  public.get_restaurant_credit_sales_total(uuid,date,date,boolean) TO authenticated;
