ALTER TABLE public.orders
  DROP CONSTRAINT orders_check,
  ADD CONSTRAINT orders_table_number_check CHECK (
    table_number IS NULL OR (
      table_number > 0
      AND source IN ('manual', 'app')
      AND consumption_option IS NOT DISTINCT FROM 'comer_no_local'
    )
  );

ALTER TABLE public.restaurant_tables
  ADD COLUMN qr_token uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

CREATE FUNCTION public.get_restaurant_qr_table(p_business_id uuid, p_qr_token uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT t.table_number
  FROM public.restaurant_tables t
  JOIN public.profiles p ON p.id = t.business_id
  WHERE t.business_id = p_business_id AND t.qr_token = p_qr_token
    AND p.profile_type = 'business';
$$;

CREATE FUNCTION public.create_restaurant_qr_order(
  p_business_id uuid, p_qr_token uuid, p_customer_name text,
  p_customer_phone text, p_items jsonb, p_total numeric, p_notes text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_table_number integer;
  order_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  SELECT t.table_number INTO v_table_number
  FROM public.restaurant_tables t
  WHERE t.business_id = p_business_id AND t.qr_token = p_qr_token
  FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR da mesa inválido' USING ERRCODE = '22023';
  END IF;

  order_id := public.create_order(
    p_business_id, auth.uid(), p_customer_name, p_customer_phone, p_items,
    p_total, 'comer_no_local', NULL, p_notes, NULL, NULL, NULL, NULL, 'entrega', NULL, NULL
  );
  UPDATE public.orders AS o SET table_number = v_table_number
  WHERE o.id = order_id AND o.business_id = p_business_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido da mesa não encontrado'; END IF;
  RETURN order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_qr_table(uuid, uuid),
  public.create_restaurant_qr_order(uuid, uuid, text, text, jsonb, numeric, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_qr_table(uuid, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_restaurant_qr_order(uuid, uuid, text, text, jsonb, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.restaurant_table_occupied(p_business_id uuid, p_table_number integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.business_id = p_business_id AND o.table_number = p_table_number
      AND o.consumption_option = 'comer_no_local'
      AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
      AND o.payment_status = 'pendente'
  );
$$;
CREATE INDEX restaurant_open_app_table_orders_idx ON public.orders (business_id, table_number)
WHERE source IS DISTINCT FROM 'manual' AND table_number IS NOT NULL
  AND consumption_option = 'comer_no_local' AND payment_status = 'pendente'
  AND status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto');
