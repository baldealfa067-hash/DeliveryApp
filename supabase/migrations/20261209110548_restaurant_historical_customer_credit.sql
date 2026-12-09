ALTER TABLE public.restaurant_customer_credit
  ALTER COLUMN customer_phone DROP NOT NULL,
  ADD COLUMN is_historical boolean NOT NULL DEFAULT false,
  ADD COLUMN historical_on date,
  ADD COLUMN historical_note text,
  ADD COLUMN historical_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT restaurant_credit_historical_fields_check CHECK (
    (is_historical OR (customer_phone IS NOT NULL AND historical_on IS NULL
      AND historical_note IS NULL AND historical_items='[]'::jsonb))
    AND jsonb_typeof(historical_items)='array'
    AND (historical_note IS NULL OR char_length(btrim(historical_note)) BETWEEN 1 AND 300)
  );

CREATE FUNCTION public.record_restaurant_historical_credit(
  p_id uuid, p_business_id uuid, p_name text, p_items jsonb, p_paid_before numeric DEFAULT 0,
  p_phone text DEFAULT NULL, p_historical_on date DEFAULT NULL, p_due date DEFAULT NULL, p_note text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  customer text := btrim(p_name);
  phone text := nullif(regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g'),'');
  note text := nullif(btrim(p_note),'');
  item jsonb;
  item_name text;
  quantity numeric;
  unit_price numeric;
  subtotal numeric;
  gross numeric := 0;
  balance numeric;
  lines jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR NOT coalesce(char_length(customer) BETWEEN 1 AND 120,false)
    OR (nullif(btrim(p_phone),'') IS NOT NULL AND NOT coalesce(phone ~ '^[+]?[0-9]{7,15}$',false))
    OR (p_historical_on IS NOT NULL AND (NOT isfinite(p_historical_on) OR p_historical_on>public.restaurant_business_day(now())))
    OR (p_due IS NOT NULL AND NOT isfinite(p_due))
    OR char_length(note)>300 THEN
    RAISE EXCEPTION 'Confirma os dados da dívida anterior.' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Indica os produtos consumidos.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Indica entre 1 e 100 produtos consumidos.' USING ERRCODE='22023';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
      OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
      OR jsonb_typeof(item->'unit_price') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Confirma o nome, a quantidade e o preço de cada produto.' USING ERRCODE='22023';
    END IF;
    item_name := btrim(item->>'name');
    quantity := (item->>'quantity')::numeric;
    unit_price := (item->>'unit_price')::numeric;
    IF char_length(item_name) NOT BETWEEN 1 AND 120
      OR quantity NOT BETWEEN 1 AND 999999 OR quantity<>trunc(quantity)
      OR unit_price NOT BETWEEN 0 AND 9999999999999 OR unit_price<>trunc(unit_price) THEN
      RAISE EXCEPTION 'Confirma o nome, a quantidade e o preço de cada produto.' USING ERRCODE='22023';
    END IF;
    subtotal := quantity*unit_price;
    gross := gross + subtotal;
    lines := lines || jsonb_build_array(jsonb_build_object(
      'name',item_name,'quantity',quantity,'unit_price',unit_price,'subtotal',subtotal
    ));
  END LOOP;
  IF gross>9999999999999 OR NOT coalesce(p_paid_before>=0 AND p_paid_before=trunc(p_paid_before) AND p_paid_before<gross,false) THEN
    RAISE EXCEPTION 'Confirma o total dos produtos e o valor já pago.' USING ERRCODE='22023';
  END IF;
  balance := gross-p_paid_before;

  INSERT INTO public.restaurant_customer_credit
    (id,business_id,customer_name,customer_phone,total,due_on,recorded_by,is_historical,historical_on,historical_note,historical_items)
  VALUES (p_id,p_business_id,customer,phone,balance,p_due,actor,true,p_historical_on,note,lines)
  ON CONFLICT (id) DO NOTHING;

  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM public.restaurant_customer_credit c
    WHERE c.id=p_id AND c.business_id=p_business_id AND c.recorded_by=actor AND c.is_historical
      AND c.customer_name=customer AND c.total=balance AND c.customer_phone IS NOT DISTINCT FROM phone
      AND c.historical_on IS NOT DISTINCT FROM p_historical_on AND c.due_on IS NOT DISTINCT FROM p_due
      AND c.historical_note IS NOT DISTINCT FROM note AND c.historical_items=lines
  ) THEN
    RAISE EXCEPTION 'Referência de dívida já utilizada.' USING ERRCODE='PT409';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.record_restaurant_historical_credit(uuid,uuid,text,jsonb,numeric,text,date,date,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_restaurant_historical_credit(uuid,uuid,text,jsonb,numeric,text,date,date,text)
  TO authenticated;

-- Opening receivables never enter sales. Their subsequent payments still
-- contribute to the real cash/Orange Money received by the current operator.
DO $$
DECLARE
  edit record;
  definition text;
  updated text;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    (
      'public.get_restaurant_credit_sales_total(uuid,date,date,boolean)',
      'WHERE c.business_id=p_business_id AND p_until-p_from',
      'WHERE c.business_id=p_business_id AND NOT c.is_historical AND p_until-p_from'
    ), (
      'public.get_restaurant_pos_sales_window(uuid,timestamptz,timestamptz)',
      'WHERE c.business_id=p_business_id AND c.recorded_at >= b.starts_at',
      'WHERE c.business_id=p_business_id AND NOT c.is_historical AND c.recorded_at >= b.starts_at'
    ), (
      'public.itudoo_ai_customer_debt_summary(uuid,date,date)',
      $anchor$to_jsonb(c)->>'historical_on' IS NOT NULL AS historical$anchor$,
      'c.is_historical AS historical'
    ), (
      'public.get_restaurant_cashier_day(uuid,date)',
      'SELECT p.method, p.amount, true FROM public.restaurant_customer_credit_payments p',
      'SELECT p.method, p.amount, NOT c.is_historical FROM public.restaurant_customer_credit_payments p
       JOIN public.restaurant_customer_credit c ON c.id=p.credit_id AND c.business_id=p.business_id'
    ), (
      'public.restaurant_cashier_session_totals(uuid)',
      'SELECT p.method, p.amount, true FROM public.restaurant_customer_credit_payments p',
      'SELECT p.method, p.amount, NOT c.is_historical FROM public.restaurant_customer_credit_payments p
       JOIN public.restaurant_customer_credit c ON c.id=p.credit_id AND c.business_id=p.business_id'
    )
  ) AS edits(signature,original,replacement)
  LOOP
    definition := pg_get_functiondef(edit.signature::regprocedure);
    updated := replace(definition,edit.original,edit.replacement);
    IF updated=definition THEN RAISE EXCEPTION 'Credit report definition changed: %',edit.signature; END IF;
    EXECUTE updated;
  END LOOP;
END;
$$;
