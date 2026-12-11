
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

  IF NOT v_staff AND
     v_order.customer_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'Acesso negado.'
      USING ERRCODE = '42501';
  END IF;

  IF v_order.source IS DISTINCT FROM 'app'
     OR v_order.consumption_option IS DISTINCT FROM 'entrega'
     OR v_order.status NOT IN (
       'novo', 'confirmado',
       'em_preparacao', 'na_cozinha'
     ) THEN
    RAISE EXCEPTION
      'Este pedido já não permite adicionar produtos.';
  END IF;

  IF v_order.payment_status IS DISTINCT FROM 'pendente'
     OR v_order.payment_method IS DISTINCT FROM 'entrega'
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
        'Produto adicional em pedido online',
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

