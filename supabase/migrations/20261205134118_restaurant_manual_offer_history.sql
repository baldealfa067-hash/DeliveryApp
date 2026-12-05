CREATE TABLE public.restaurant_manual_offer_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_number integer NOT NULL,
  item_name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 300 AND reason ~ '[^[:space:]]'),
  recorded_by uuid NOT NULL,
  operator_name text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX restaurant_manual_offer_history_business_idx
ON public.restaurant_manual_offer_history (business_id, recorded_at DESC, id DESC);

ALTER TABLE public.restaurant_manual_offer_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_manual_offer_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.restaurant_manual_offer_history TO authenticated;
CREATE POLICY restaurant_owner_reads_manual_offers ON public.restaurant_manual_offer_history
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));

-- Preserve the existing manual-order API, permission checks and stock logic.
-- An exception inserting the history also rolls back the order and stock update.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer,uuid)'::regprocedure
  );
  create_anchor text := '  v_order_id := public.create_manual_order_internal(';
  return_anchor text := '  RETURN v_order_id;';
BEGIN
  IF strpos(definition, create_anchor) = 0 OR strpos(definition, return_anchor) = 0 THEN
    RAISE EXCEPTION 'Unexpected manual order function definition';
  END IF;
  definition := replace(definition, create_anchor, $body$  IF jsonb_typeof(p_items) = 'array' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS item(value)
    WHERE item.value->'complimentary' = 'true'::jsonb
      AND NOT coalesce(nullif(item.value->>'menu_item_id', '') IS NOT NULL
        AND coalesce(nullif(item.value->>'qty',''), nullif(item.value->>'quantity',''))::integer > 0
        AND jsonb_typeof(item.value->'offer_reason') = 'string'
        AND char_length(btrim(item.value->>'offer_reason')) BETWEEN 1 AND 300
        AND item.value->>'offer_reason' ~ '[^[:space:]]', false)
  ) THEN
    RAISE EXCEPTION 'Indica o motivo de cada oferta.' USING ERRCODE = '22023';
  END IF;

  v_order_id := public.create_manual_order_internal($body$);
  EXECUTE replace(definition, return_anchor, $body$  INSERT INTO public.restaurant_manual_offer_history
    (business_id, order_id, order_number, item_name, quantity, reason, recorded_by, operator_name)
  SELECT o.business_id, o.id, o.order_number, menu.name, coalesce(nullif(item.value->>'qty',''), nullif(item.value->>'quantity',''))::integer,
    btrim(item.value->>'offer_reason'), auth.uid(),
    coalesce(nullif(u.raw_user_meta_data->>'full_name',''), nullif(u.phone,''),
      regexp_replace(u.email::text, '^r([0-9]+)@deliveryapp[.]gw$', '\1'))
  FROM public.orders o
  CROSS JOIN LATERAL jsonb_array_elements(p_items) AS item(value)
  JOIN public.menu_items menu ON menu.id = (item.value->>'menu_item_id')::uuid
    AND menu.business_id = p_business_id
  LEFT JOIN auth.users u ON u.id = auth.uid()
  WHERE o.id = v_order_id AND item.value->'complimentary' = 'true'::jsonb;

  RETURN v_order_id;$body$);
END;
$migration$;
