ALTER TABLE public.orders ADD COLUMN restaurant_group_id uuid;
CREATE INDEX orders_restaurant_group_idx ON public.orders (restaurant_group_id)
  WHERE restaurant_group_id IS NOT NULL;

DO $$
DECLARE
  definition text := pg_get_functiondef('public.get_business_orders(uuid,text)'::regprocedure);
BEGIN
  IF strpos(definition, 'table_number integer)') = 0
    OR strpos(definition, 'o.table_number') = 0 THEN
    RAISE EXCEPTION 'Unexpected restaurant order list definition';
  END IF;
  DROP FUNCTION public.get_business_orders(uuid,text);
  EXECUTE replace(replace(definition, 'table_number integer)', 'table_number integer, restaurant_group_id uuid)'),
    'o.table_number', 'o.table_number, o.restaurant_group_id');
END;
$$;
REVOKE ALL ON FUNCTION public.get_business_orders(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_business_orders(uuid,text) TO authenticated, service_role;

CREATE FUNCTION public.group_restaurant_orders(p_main_order_id uuid, p_order_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  main_order public.orders%ROWTYPE;
  candidate public.orders%ROWTYPE;
  group_id uuid;
  requested integer := cardinality(p_order_ids);
  found_count integer := 0;
  destination integer;
BEGIN
  IF auth.uid() IS NULL OR requested IS NULL OR requested NOT BETWEEN 1 AND 50
    OR p_main_order_id = ANY(p_order_ids) THEN
    RAISE EXCEPTION 'Seleciona os pedidos que queres juntar.';
  END IF;

  -- Lock all requested orders in a stable order before validating their state.
  PERFORM 1 FROM public.orders AS o
    WHERE o.id = p_main_order_id OR o.id = ANY(p_order_ids)
    ORDER BY o.id FOR UPDATE;

  SELECT * INTO main_order FROM public.orders WHERE id = p_main_order_id;
  IF NOT FOUND OR NOT coalesce(public.has_restaurant_permission(main_order.business_id,'orders')
    OR public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado.';
  END IF;
  IF main_order.source IS DISTINCT FROM 'manual'
    OR main_order.consumption_option NOT IN ('comer_no_local','para_levar')
    OR main_order.status NOT IN ('novo','confirmado','em_preparacao','pronto') THEN
    RAISE EXCEPTION 'Escolhe um pedido manual em aberto.';
  END IF;

  group_id := coalesce(main_order.restaurant_group_id, main_order.id);
  IF main_order.id <> group_id THEN
    RAISE EXCEPTION 'Abre o pedido principal para juntar mais pedidos.';
  END IF;
  destination := main_order.table_number;

  FOR candidate IN SELECT * FROM public.orders WHERE id = ANY(p_order_ids) LOOP
    IF candidate.business_id IS DISTINCT FROM main_order.business_id
      OR candidate.source IS DISTINCT FROM 'manual'
      OR candidate.consumption_option IS DISTINCT FROM main_order.consumption_option
      OR candidate.status NOT IN ('novo','confirmado','em_preparacao','pronto')
      OR (candidate.restaurant_group_id IS NOT NULL AND candidate.restaurant_group_id <> group_id)
      OR (destination IS NOT NULL AND candidate.table_number IS NOT NULL AND destination <> candidate.table_number) THEN
      RAISE EXCEPTION 'Junta apenas pedidos em aberto do mesmo tipo e da mesma mesa.';
    END IF;
    destination := coalesce(destination, candidate.table_number);
    found_count := found_count + 1;
  END LOOP;
  IF found_count <> requested THEN
    RAISE EXCEPTION 'A lista de pedidos mudou. Atualiza e tenta de novo.';
  END IF;

  UPDATE public.orders AS o
  SET restaurant_group_id = group_id, table_number = coalesce(o.table_number,destination)
  WHERE o.id = p_main_order_id OR o.id = ANY(p_order_ids);
END;
$$;

CREATE FUNCTION public.advance_restaurant_order_group(p_main_order_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  main_order public.orders%ROWTYPE;
  member public.orders%ROWTYPE;
  changed integer := 0;
BEGIN
  SELECT * INTO main_order FROM public.orders WHERE id = p_main_order_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL
    OR main_order.restaurant_group_id IS DISTINCT FROM p_main_order_id
    OR NOT coalesce(public.has_restaurant_permission(main_order.business_id,'orders')
      OR public.has_role(auth.uid(),'admin'),false)
    OR p_status IS NULL OR p_status NOT IN ('confirmado','concluido') THEN
    RAISE EXCEPTION 'Conta indisponível.';
  END IF;

  FOR member IN SELECT * FROM public.orders
    WHERE restaurant_group_id = p_main_order_id AND business_id = main_order.business_id
    ORDER BY id FOR UPDATE
  LOOP
    IF member.status IN ('concluido','cancelado') THEN CONTINUE; END IF;
    IF p_status = 'concluido' AND member.status <> 'pronto' THEN
      RAISE EXCEPTION 'Todos os pedidos da conta têm de estar prontos.';
    END IF;
    IF p_status = 'confirmado' AND member.status <> 'novo' THEN CONTINUE; END IF;
    PERFORM public.update_order_status(member.id,p_status);
    changed := changed + 1;
  END LOOP;
  IF changed = 0 THEN RAISE EXCEPTION 'A conta já está atualizada.'; END IF;
END;
$$;

CREATE FUNCTION public.mark_restaurant_order_offer(p_order_id uuid, p_expected_items jsonb, p_item_index integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target public.orders%ROWTYPE;
  item jsonb;
  snapshot_id uuid;
  revised_items jsonb;
  revised_total numeric;
BEGIN
  SELECT * INTO target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL
    OR NOT coalesce(public.has_restaurant_permission(target.business_id,'orders')
      OR public.has_role(auth.uid(),'admin'),false)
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
  ELSE
    item := target.items -> p_item_index;
    SELECT oi.id INTO snapshot_id FROM public.order_items AS oi
    WHERE oi.order_id = target.id AND oi.name_snapshot = item->>'name'
      AND oi.qty = (item->>'qty')::integer AND oi.unit_price_snapshot = (item->>'price')::numeric
      AND (oi.menu_item_id IS NULL OR oi.menu_item_id = (item->>'menu_item_id')::uuid)
    ORDER BY oi.id LIMIT 1;
    IF snapshot_id IS NULL AND EXISTS (SELECT 1 FROM public.order_items WHERE order_id = target.id) THEN
      RAISE EXCEPTION 'O artigo deixou de estar disponível neste pedido.';
    END IF;
    UPDATE public.order_items SET unit_price_snapshot = 0 WHERE id = snapshot_id;
  END IF;

  SELECT jsonb_agg(
    CASE WHEN p_item_index IS NULL OR ord = p_item_index + 1
      THEN value || '{"price":0,"complimentary":true}'::jsonb ELSE value END ORDER BY ord
  ), coalesce(sum((value->>'price')::numeric * (value->>'qty')::integer)
    FILTER (WHERE p_item_index IS NOT NULL AND ord <> p_item_index + 1),0)
  INTO revised_items,revised_total
  FROM jsonb_array_elements(target.items) WITH ORDINALITY AS rows(value,ord);

  UPDATE public.orders SET items = revised_items, total = revised_total WHERE id = target.id;
  INSERT INTO public.order_status_history (order_id,status,note,created_by)
    VALUES (target.id,target.status,
      CASE WHEN p_item_index IS NULL THEN 'Pedido marcado como oferta'
        ELSE 'Artigo marcado como oferta: ' || (item->>'name') END,auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.group_restaurant_orders(uuid,uuid[]),
  public.advance_restaurant_order_group(uuid,text),
  public.mark_restaurant_order_offer(uuid,jsonb,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.group_restaurant_orders(uuid,uuid[]),
  public.advance_restaurant_order_group(uuid,text),
  public.mark_restaurant_order_offer(uuid,jsonb,integer) TO authenticated;
