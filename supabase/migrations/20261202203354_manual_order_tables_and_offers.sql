ALTER TABLE public.orders ADD COLUMN table_number integer
  CHECK (table_number IS NULL OR (table_number > 0 AND source IS NOT DISTINCT FROM 'manual'
    AND consumption_option IS NOT DISTINCT FROM 'comer_no_local'));

-- Extend the current checkout in place so stock, delivery and completion still
-- use the same prices and item snapshots in the original transaction.
DO $migration$
DECLARE
  internal_signature constant text := 'public.create_manual_order_internal(uuid,jsonb,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision)';
  public_signature constant text := 'public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid)';
  internal_definition text := pg_get_functiondef(internal_signature::regprocedure);
  public_definition text := pg_get_functiondef(public_signature::regprocedure);
  list_definition text := pg_get_functiondef('public.get_business_orders(uuid,text)'::regprocedure);
BEGIN
  IF strpos(internal_definition, 'v_total := v_total + (v_mi_preco * v_qty);') = 0
    OR strpos(internal_definition, '''price'', v_mi_preco, ''qty'', v_qty);') = 0
    OR strpos(internal_definition, 'items, total, status, consumption_option, source,') = 0
    OR strpos(internal_definition, 'v_items_norm, v_total, ''confirmado'', p_consumption_option, ''manual'',') = 0
    OR strpos(public_definition, 'p_concluir, p_delivery_quote_id, p_customer_lat, p_customer_lng') = 0
    OR strpos(list_definition, 'source text)') = 0
    OR strpos(list_definition, 'COALESCE(o.source, ''app'')') = 0 THEN
    RAISE EXCEPTION 'Unexpected restaurant order function definitions';
  END IF;

  internal_definition := replace(internal_definition, ')' || chr(10) || ' RETURNS',
    ', p_table_number integer DEFAULT NULL)' || chr(10) || ' RETURNS');
  internal_definition := replace(internal_definition, 'v_total := v_total + (v_mi_preco * v_qty);',
    $body$IF v_item->'complimentary' = 'true'::jsonb THEN
      v_mi_preco := 0;
    END IF;
    v_total := v_total + (v_mi_preco * v_qty);$body$);
  internal_definition := replace(internal_definition, '''price'', v_mi_preco, ''qty'', v_qty);',
    $body$'price', v_mi_preco, 'qty', v_qty,
      'complimentary', COALESCE(v_item->'complimentary' = 'true'::jsonb, false));$body$);
  internal_definition := replace(internal_definition, 'items, total, status, consumption_option, source,',
    'items, total, status, consumption_option, source, table_number,');
  internal_definition := replace(internal_definition, 'v_items_norm, v_total, ''confirmado'', p_consumption_option, ''manual'',',
    'v_items_norm, v_total, ''confirmado'', p_consumption_option, ''manual'', p_table_number,');

  public_definition := replace(public_definition, ')' || chr(10) || ' RETURNS',
    ', p_table_number integer DEFAULT NULL)' || chr(10) || ' RETURNS');
  public_definition := replace(public_definition, 'p_concluir, p_delivery_quote_id, p_customer_lat, p_customer_lng',
    'p_concluir, p_delivery_quote_id, p_customer_lat, p_customer_lng, p_table_number');

  list_definition := replace(list_definition, 'source text)', 'source text, table_number integer)');
  list_definition := replace(list_definition, 'COALESCE(o.source, ''app'')',
    'COALESCE(o.source, ''app''), o.table_number');

  EXECUTE 'DROP FUNCTION ' || public_signature;
  EXECUTE 'DROP FUNCTION ' || internal_signature;
  DROP FUNCTION public.get_business_orders(uuid,text);
  EXECUTE internal_definition;
  EXECUTE public_definition;
  EXECUTE list_definition;
END
$migration$;

REVOKE ALL ON FUNCTION
  public.create_manual_order_internal(uuid,jsonb,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,integer),
  public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer),
  public.get_business_orders(uuid,text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.create_manual_order_internal(uuid,jsonb,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,integer)
TO service_role;
GRANT EXECUTE ON FUNCTION
  public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer),
  public.get_business_orders(uuid,text)
TO authenticated, service_role;

CREATE FUNCTION public.move_manual_order_table(p_order_id uuid, p_table_number integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_table_number IS NULL OR p_table_number <= 0 THEN
    RETURN false;
  END IF;

  UPDATE public.orders AS o
  SET table_number = p_table_number
  WHERE o.id = p_order_id
    AND o.source = 'manual'
    AND o.consumption_option = 'comer_no_local'
    AND o.status IN ('novo', 'confirmado', 'em_preparacao', 'pronto')
    AND (public.has_restaurant_permission(o.business_id, 'orders')
      OR public.has_role(auth.uid(), 'admin'));

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.move_manual_order_table(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_manual_order_table(uuid,integer) TO authenticated;
