-- Keep the authenticated checkout signature and share its transaction logic.
DO $migration$
DECLARE
  signature constant text := 'public.create_order(uuid,uuid,text,text,jsonb,numeric,text,text,text,text,double precision,double precision,text,text,text,uuid)';
  guard constant text := '  PERFORM public.assert_can_order_for(p_business_id, p_customer_id);';
  phone_guard constant text := 'IF p_customer_phone IS NULL OR btrim(p_customer_phone) = '''' THEN';
  definition text := pg_get_functiondef(signature::regprocedure);
BEGIN
  IF strpos(definition, guard) = 0 OR strpos(definition, phone_guard) = 0 THEN
    RAISE EXCEPTION 'Unexpected checkout definition';
  END IF;
  EXECUTE replace(replace(replace(definition, 'FUNCTION public.create_order(', 'FUNCTION public.create_order_core('), guard, ''),
    phone_guard, 'IF p_customer_phone IS NOT NULL AND btrim(p_customer_phone) = '''' THEN');
END;
$migration$;

REVOKE ALL ON FUNCTION public.create_order_core(uuid,uuid,text,text,jsonb,numeric,text,text,text,text,double precision,double precision,text,text,text,uuid)
FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_order(
  p_business_id uuid, p_customer_id uuid, p_customer_name text, p_customer_phone text,
  p_items jsonb, p_total numeric, p_consumption_option text,
  p_address text DEFAULT NULL, p_notes text DEFAULT NULL, p_bairro text DEFAULT NULL,
  p_customer_lat double precision DEFAULT NULL, p_customer_lng double precision DEFAULT NULL,
  p_voice_note_url text DEFAULT NULL, p_payment_method text DEFAULT 'entrega',
  p_payment_proof_url text DEFAULT NULL, p_delivery_quote_id uuid DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM public.assert_can_order_for(p_business_id, p_customer_id);
  RETURN public.create_order_core(
    p_business_id, p_customer_id, p_customer_name, coalesce(p_customer_phone, ''),
    p_items, p_total, p_consumption_option, p_address, p_notes, p_bairro,
    p_customer_lat, p_customer_lng, p_voice_note_url, p_payment_method, p_payment_proof_url, p_delivery_quote_id
  );
END;
$$;

ALTER TABLE public.orders ADD COLUMN table_guest_request_id uuid;
CREATE UNIQUE INDEX orders_table_guest_request_idx
  ON public.orders (business_id, table_number, table_guest_request_id)
  WHERE table_guest_request_id IS NOT NULL;
CREATE INDEX orders_table_guest_recent_idx
  ON public.orders (business_id, table_number, created_at)
  WHERE table_guest_request_id IS NOT NULL;

CREATE FUNCTION public.create_restaurant_guest_table_order(
  p_business_id uuid, p_qr_token uuid, p_request_id uuid, p_customer_name text,
  p_items jsonb, p_total numeric
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_table_number integer;
  v_order_id uuid;
  v_order_number integer;
BEGIN
  IF p_request_id IS NULL OR p_total IS NULL
    OR char_length(coalesce(p_customer_name, '')) > 120
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
    OR octet_length(p_items::text) > 20000 THEN
    RAISE EXCEPTION 'Pedido inválido' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Pedido inválido' USING ERRCODE = '22023';
  END IF;

  SELECT t.table_number INTO v_table_number FROM public.restaurant_tables t
  WHERE t.business_id = p_business_id AND t.qr_token = p_qr_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR da mesa inválido' USING ERRCODE = '22023'; END IF;

  SELECT o.order_number INTO v_order_number FROM public.orders o
  WHERE o.business_id = p_business_id AND o.table_number = v_table_number
    AND o.table_guest_request_id = p_request_id;
  IF FOUND THEN RETURN v_order_number; END IF;

  IF (SELECT count(*) FROM public.orders o WHERE o.business_id = p_business_id
    AND o.table_number = v_table_number AND o.table_guest_request_id IS NOT NULL
    AND o.created_at >= now() - interval '1 minute') >= 10 THEN
    RAISE EXCEPTION 'Demasiados pedidos nesta mesa. Tenta novamente dentro de um minuto.' USING ERRCODE = 'PT429';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS item
    WHERE (item->>'qty') IS NULL OR item->>'qty' !~ '^([1-9]|[1-9][0-9])$'
      OR nullif(item->>'menu_item_id', '') IS NULL) THEN
    RAISE EXCEPTION 'Artigos inválidos' USING ERRCODE = '22023';
  END IF;

  v_order_id := public.create_order_core(
    p_business_id, auth.uid(), p_customer_name, NULL, p_items,
    p_total, 'comer_no_local', NULL, NULL, NULL, NULL, NULL, NULL, 'entrega', NULL, NULL
  );
  UPDATE public.orders AS o
  SET table_number = v_table_number, table_guest_request_id = p_request_id
  WHERE o.id = v_order_id AND o.business_id = p_business_id
  RETURNING o.order_number INTO v_order_number;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido da mesa não encontrado'; END IF;
  RETURN v_order_number;
END;
$$;

REVOKE ALL ON FUNCTION public.create_restaurant_guest_table_order(uuid,uuid,uuid,text,jsonb,numeric)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_restaurant_guest_table_order(uuid,uuid,uuid,text,jsonb,numeric)
TO anon, authenticated;
