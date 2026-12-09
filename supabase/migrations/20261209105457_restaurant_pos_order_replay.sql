CREATE TABLE public.restaurant_pos_order_requests (
  operator_id uuid NOT NULL,
  business_id uuid NOT NULL,
  request_id uuid NOT NULL,
  payload_hash text NOT NULL,
  order_id uuid NOT NULL,
  PRIMARY KEY (operator_id, business_id, request_id)
);

ALTER TABLE public.restaurant_pos_order_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.restaurant_pos_order_requests FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.submit_restaurant_pos_order(
  p_business_id uuid,
  p_operator_id uuid,
  p_request_id uuid,
  p_items jsonb,
  p_consumption_option text,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_table_number integer DEFAULT NULL,
  p_account_order_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  request_hash text;
  saved public.restaurant_pos_order_requests%ROWTYPE;
  new_order_id uuid;
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_operator_id
    OR NOT coalesce(public.has_restaurant_permission(p_business_id, 'orders'), false) THEN
    RAISE EXCEPTION 'Sem permissão para lançar pedidos.' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_consumption_option IS NULL
    OR p_consumption_option NOT IN ('comer_no_local', 'para_levar') THEN
    RAISE EXCEPTION 'Pedido de caixa inválido.' USING ERRCODE = '22023';
  END IF;

  request_hash := encode(sha256(convert_to(jsonb_build_array(
    p_items, p_consumption_option, p_customer_name, p_customer_phone, p_table_number, p_account_order_id
  )::text, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'restaurant_pos_request:' || actor || ':' || p_business_id || ':' || p_request_id, 0
  ));

  SELECT * INTO saved
    FROM public.restaurant_pos_order_requests
    WHERE operator_id = actor AND business_id = p_business_id AND request_id = p_request_id;
  IF FOUND THEN
    IF saved.payload_hash IS DISTINCT FROM request_hash THEN
      RAISE EXCEPTION 'Este pedido já foi registado com outros dados.' USING ERRCODE = 'PT409';
    END IF;
    RETURN saved.order_id;
  END IF;

  new_order_id := public.create_manual_order(
    p_business_id => p_business_id,
    p_items => p_items,
    p_consumption_option => p_consumption_option,
    p_customer_name => p_customer_name,
    p_customer_phone => p_customer_phone,
    p_concluir => false,
    p_table_number => p_table_number,
    p_account_order_id => p_account_order_id
  );

  INSERT INTO public.restaurant_pos_order_requests
    (operator_id, business_id, request_id, payload_hash, order_id)
  VALUES (actor, p_business_id, p_request_id, request_hash, new_order_id);
  RETURN new_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_restaurant_pos_order(uuid, uuid, uuid, jsonb, text, text, text, integer, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_restaurant_pos_order(uuid, uuid, uuid, jsonb, text, text, text, integer, uuid)
  TO authenticated;
