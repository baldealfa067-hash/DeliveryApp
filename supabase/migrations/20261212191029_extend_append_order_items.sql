
CREATE OR REPLACE FUNCTION public.append_online_order_items(
  p_order_id uuid,
  p_items jsonb,
  p_expected_total numeric,
  p_expected_order_total numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_menu public.menu_items%ROWTYPE;
  v_item record;
  v_actor uuid := auth.uid();
  v_staff boolean;
  v_recipient uuid;
  v_price numeric;
  v_addition numeric := 0;
  v_new_items jsonb := '[]'::jsonb;
  v_stock integer;
BEGIN

  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sessão obrigatória.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.business_id IS NULL THEN
    RAISE EXCEPTION 'Pedido indisponível.';
  END IF;

  v_staff := coalesce(
    public.has_restaurant_permission(
      v_order.business_id, 'orders'
    ), false
  );

  IF NOT v_staff AND (v_order.source IS DISTINCT FROM 'app' OR
     v_order.customer_id IS DISTINCT FROM v_actor) THEN
    RAISE EXCEPTION 'Acesso negado.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT coalesce((
    v_order.source='app' AND v_order.consumption_option='entrega'
    AND v_order.status IN ('novo','confirmado','em_preparacao','na_cozinha')
  ) OR (
    v_staff AND v_order.source='manual'
    AND v_order.consumption_option IN ('comer_no_local','para_levar','entrega')
    AND v_order.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
  ), false) THEN
    RAISE EXCEPTION 'Este pedido já não permite adicionar produtos.';
  END IF;

  IF v_order.payment_status IS DISTINCT FROM 'pendente'
     OR (v_order.source='app' AND v_order.payment_method IS DISTINCT FROM 'entrega')
     OR v_order.payment_method='online'
     OR v_order.payment_proof_url IS NOT NULL
     OR EXISTS (
       SELECT 1
       FROM public.restaurant_receipt_orders
       WHERE order_id = p_order_id
     )
     OR EXISTS (
       SELECT 1
       FROM public.restaurant_customer_credit_orders
       WHERE order_id = p_order_id
     )
     OR EXISTS (
       SELECT 1
       FROM public.deliveries
       WHERE order_id = p_order_id
     ) THEN
    RAISE EXCEPTION
      'Pedido pago ou entrega já iniciada.';
  END IF;

  IF v_order.total IS DISTINCT FROM p_expected_order_total THEN
    RAISE EXCEPTION
      'O pedido foi alterado. Atualiza antes de continuar.'
      USING ERRCODE = 'PT409';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Lista de produtos inválida.';
  END IF;

  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Seleciona entre 1 e 50 artigos.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) e
    WHERE jsonb_typeof(e) IS DISTINCT FROM 'object'
       OR NOT coalesce(
         (e->>'menu_item_id') ~*
         '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',
         false
       )
       OR NOT coalesce(
         (e->>'qty') ~ '^[1-9][0-9]?$',
         false
       )
  ) THEN
    RAISE EXCEPTION 'Produto ou quantidade inválida.';
  END IF;

  FOR v_item IN
    SELECT
      (e->>'menu_item_id')::uuid AS menu_item_id,
      sum((e->>'qty')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) e
    GROUP BY (e->>'menu_item_id')::uuid
    ORDER BY (e->>'menu_item_id')::uuid
  LOOP

    IF v_item.qty > 99 THEN
      RAISE EXCEPTION 'Quantidade máxima excedida.';
    END IF;

    SELECT * INTO v_menu
    FROM public.menu_items
    WHERE id = v_item.menu_item_id
      AND business_id = v_order.business_id
    FOR UPDATE;

    IF NOT FOUND OR
       v_menu.is_available IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Produto indisponível.';
    END IF;

    v_price := public.calculate_menu_promotion_price(
      v_menu.price,
      v_menu.promotion_enabled,
      v_menu.promotion_percent,
      v_menu.promotion_starts_at,
      v_menu.promotion_ends_at
    );

    IF v_price IS NULL OR v_price <= 0 THEN
      RAISE EXCEPTION 'Preço inválido.';
    END IF;

    IF v_menu.track_stock THEN

      UPDATE public.menu_items
      SET stock_qty = stock_qty - v_item.qty
      WHERE id = v_menu.id
        AND business_id = v_order.business_id
        AND stock_qty >= v_item.qty
      RETURNING stock_qty INTO v_stock;

      IF NOT FOUND THEN
        RAISE EXCEPTION
          'Stock insuficiente de %', v_menu.name;
      END IF;

      INSERT INTO public.stock_adjustments (
        menu_item_id, order_id, delta,
        qty_antes, qty_depois, motivo, created_by
      ) VALUES (
        v_menu.id, p_order_id, -v_item.qty,
        v_stock + v_item.qty, v_stock,
        'Produto adicional no pedido',
        v_actor
      );

    END IF;

    INSERT INTO public.order_items (
      order_id, menu_item_id,
      name_snapshot, unit_price_snapshot, qty
    ) VALUES (
      p_order_id, v_menu.id,
      v_menu.name, v_price, v_item.qty
    );

    v_new_items := v_new_items || jsonb_build_array(
      jsonb_build_object(
        'menu_item_id', v_menu.id,
        'name', v_menu.name,
        'price', v_price,
        'qty', v_item.qty,
        'added_at', now(),
        'added_by_role',
          CASE WHEN v_staff THEN 'restaurant'
               ELSE 'customer' END
      )
    );

    v_addition := v_addition + v_price * v_item.qty;

  END LOOP;

  IF p_expected_total IS NULL OR
     round(p_expected_total, 2) <>
     round(v_addition, 2) THEN
    RAISE EXCEPTION
      'Os preços mudaram. Atualiza o menu.'
      USING ERRCODE = 'PT409';
  END IF;

  UPDATE public.orders
  SET items = items || v_new_items,
      total = total + v_addition,
      updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.order_status_history (
    order_id, status, note, created_by
  ) VALUES (
    p_order_id,
    v_order.status,
    format(
      'Produtos adicionais: %s FCFA. Adicionados por: %s',
      v_addition,
      CASE WHEN v_staff THEN 'restaurante'
           ELSE 'cliente' END
    ),
    v_actor
  );

  IF NOT v_staff THEN

    FOR v_recipient IN
      SELECT DISTINCT recipients.user_id
      FROM (
        SELECT user_id
        FROM public.profiles
        WHERE id = v_order.business_id

        UNION

        SELECT user_id
        FROM public.restaurant_team
        WHERE business_id = v_order.business_id
          AND 'orders' = ANY(permissions)
      ) recipients
      JOIN auth.users u ON u.id = recipients.user_id
      WHERE recipients.user_id <> v_actor
    LOOP

      PERFORM public.create_notification(
        v_recipient,
        'Produtos adicionais - Pedido #' ||
          v_order.order_number,
        'O cliente adicionou produtos no valor de ' ||
          v_addition || ' FCFA.',
        'order', 'order', p_order_id
      );

    END LOOP;

  ELSIF v_order.customer_id IS NOT NULL
    AND v_order.customer_id <> v_actor THEN

    PERFORM public.create_notification(
      v_order.customer_id,
      'Pedido #' || v_order.order_number ||
        ' atualizado',
      'O restaurante adicionou produtos no valor de ' ||
        v_addition || ' FCFA.',
      'order', 'order', p_order_id
    );

  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'added_total', v_addition,
    'total', v_order.total + v_addition,
    'delivery_fee', v_order.delivery_fee,
    'added_items', v_new_items
  );

END;
$function$;

REVOKE ALL ON FUNCTION
public.append_online_order_items(
  uuid, jsonb, numeric, numeric
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
public.append_online_order_items(
  uuid, jsonb, numeric, numeric
) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_restaurant_cashier_queue(p_business_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',o.id,'order_number',o.order_number,'restaurant_group_id',o.restaurant_group_id,
      'table_number',o.table_number,'consumption_option',o.consumption_option,
      'created_at',o.created_at,'customer_name',o.customer_name,'items',o.items,'total',o.total,
      'business_id',o.business_id,'source',o.source,'status',o.status,'payment_method',o.payment_method,'payment_status',o.payment_status,'payment_proof_url',o.payment_proof_url,'delivery_fee',o.delivery_fee,'customer_id',o.customer_id,'customer_phone',o.customer_phone,'address',o.address,'notes',o.notes,'preparation_time',o.preparation_time,'updated_at',o.updated_at,'bairro',o.bairro,'delivery_code',o.delivery_code,'voice_note_url',o.voice_note_url,
      'employee', coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.phone,''),regexp_replace(u.email::text, '^r([0-9]+)@deliveryapp[.]gw$', '\1'))
    ) ORDER BY o.created_at,o.id),'[]'::jsonb)
    FROM public.orders o
    LEFT JOIN LATERAL (
      SELECT h.created_by FROM public.order_status_history h WHERE h.order_id=o.id
      ORDER BY h.created_at,h.id LIMIT 1
    ) AS creator ON true
    LEFT JOIN auth.users u ON u.id=creator.created_by
    WHERE o.business_id=p_business_id AND o.source='manual' AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
      AND o.consumption_option IN ('comer_no_local','para_levar')
      AND (o.consumption_option <> 'comer_no_local' OR o.table_number IS NOT NULL)
      AND o.payment_status='pendente' AND o.payment_method IS DISTINCT FROM 'online'
      AND o.payment_proof_url IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders m WHERE m.order_id=o.id)
  );
END;
$function$
;

CREATE FUNCTION public.get_customer_orders_with_source(p_customer_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('source', o.source)
    ORDER BY c.created_at DESC), '[]'::jsonb)
  FROM public.get_customer_orders(p_customer_id) c
  JOIN public.orders o ON o.id=c.id;
$$;
REVOKE ALL ON FUNCTION public.get_customer_orders_with_source(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_orders_with_source(uuid) TO authenticated;

CREATE TABLE public.order_item_append_requests (
  request_id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id),
  actor_id uuid NOT NULL,
  payload jsonb NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.order_item_append_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_item_append_requests FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.append_order_items(
  p_order_id uuid, p_items jsonb, p_expected_total numeric,
  p_expected_order_total numeric, p_request_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  previous public.order_item_append_requests%ROWTYPE;
  payload jsonb := jsonb_build_object('order',p_order_id,'items',p_items,
    'addition',p_expected_total,'total',p_expected_order_total);
  result jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'Sessão e referência obrigatórias.' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('append_order_items:' || p_request_id,0));
  SELECT * INTO previous FROM public.order_item_append_requests WHERE request_id=p_request_id;
  IF FOUND THEN
    IF previous.actor_id IS DISTINCT FROM auth.uid() OR previous.payload IS DISTINCT FROM payload THEN
      RAISE EXCEPTION 'A referência já foi utilizada.' USING ERRCODE='PT409';
    END IF;
    RETURN previous.result;
  END IF;
  result := public.append_online_order_items(p_order_id,p_items,p_expected_total,p_expected_order_total);
  INSERT INTO public.order_item_append_requests(request_id,order_id,actor_id,payload,result)
    VALUES (p_request_id,p_order_id,auth.uid(),payload,result);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.append_order_items(uuid,jsonb,numeric,numeric,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_order_items(uuid,jsonb,numeric,numeric,uuid) TO authenticated;
