CREATE TABLE public.restaurant_market_lists (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  planned_on date NOT NULL,
  preferred_supplier_id uuid,
  preferred_supplier_name text,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
  bought_on date,
  purchase_id uuid REFERENCES public.restaurant_purchases(id) ON DELETE SET NULL,
  validated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX restaurant_market_lists_recent ON public.restaurant_market_lists (business_id, created_at DESC, id);
ALTER TABLE public.restaurant_market_lists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_market_lists FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.restaurant_market_lists TO authenticated;
CREATE POLICY restaurant_owner_reads_market_lists ON public.restaurant_market_lists FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

CREATE FUNCTION public.save_restaurant_market_list(
  p_id uuid, p_business_id uuid, p_planned_on date, p_lines jsonb, p_supplier_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  supplier_name text;
  snapshot jsonb;
  item_count integer;
  saved uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR p_planned_on IS NULL OR NOT isfinite(p_planned_on)
    OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Ficha inválida.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Adiciona de 1 a 100 artigos.' USING ERRCODE='22023';
  END IF;
  IF p_supplier_id IS NOT NULL THEN
    SELECT s.name INTO supplier_name FROM public.restaurant_suppliers s WHERE s.business_id=p_business_id AND s.id=p_supplier_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Fornecedor inválido.' USING ERRCODE='22023'; END IF;
  END IF;
  WITH lines AS (
    SELECT * FROM jsonb_to_recordset(p_lines) AS row(product_id uuid, quantity numeric, category text, line_total numeric)
  ), valid AS (
    SELECT l.*, p.name, CASE WHEN p.purchase_by_weight THEN 'kg' ELSE p.unit END AS unit, p.purchase_by_weight
    FROM lines l JOIN public.restaurant_products p ON p.id=l.product_id AND p.business_id=p_business_id
    WHERE l.quantity BETWEEN 0.001 AND 999999 AND l.quantity=round(l.quantity,3)
      AND l.category IN ('kitchen','bar')
      AND (l.line_total IS NULL OR (l.line_total BETWEEN 0 AND 99999999 AND l.line_total=round(l.line_total)))
  )
  SELECT count(*), jsonb_agg(to_jsonb(v) ORDER BY v.category,v.name,v.product_id) INTO item_count,snapshot FROM valid v;
  IF item_count <> jsonb_array_length(p_lines)
    OR (SELECT count(DISTINCT (r->>'product_id',r->>'category')) FROM jsonb_array_elements(snapshot) r) <> item_count THEN
    RAISE EXCEPTION 'Confirma os produtos, quantidades e valores da ficha.' USING ERRCODE='22023';
  END IF;

  INSERT INTO public.restaurant_market_lists AS m (id,business_id,planned_on,preferred_supplier_id,preferred_supplier_name,lines)
  VALUES (p_id,p_business_id,p_planned_on,p_supplier_id,supplier_name,snapshot)
  ON CONFLICT (id) DO UPDATE SET planned_on=excluded.planned_on, preferred_supplier_id=excluded.preferred_supplier_id,
    preferred_supplier_name=excluded.preferred_supplier_name, lines=excluded.lines
  WHERE m.business_id=p_business_id AND m.validated_at IS NULL
  RETURNING id INTO saved;
  IF saved IS NULL THEN RAISE EXCEPTION 'Esta ficha já não pode ser alterada.' USING ERRCODE='PT409'; END IF;
  RETURN saved;
END;
$$;

CREATE FUNCTION public.validate_restaurant_market_list(
  p_id uuid, p_business_id uuid, p_bought_on date, p_lines jsonb,
  p_supplier_id uuid DEFAULT NULL, p_method text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  list public.restaurant_market_lists%ROWTYPE;
  supplier uuid := p_supplier_id;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  SELECT * INTO list FROM public.restaurant_market_lists WHERE id=p_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ficha não encontrada.' USING ERRCODE='PT404'; END IF;
  IF list.validated_at IS NOT NULL THEN
    IF list.purchase_id IS NULL THEN RAISE EXCEPTION 'A compra desta ficha já foi removida.' USING ERRCODE='PT409'; END IF;
    RETURN list.purchase_id;
  END IF;
  IF p_bought_on IS NULL OR NOT isfinite(p_bought_on) OR p_bought_on > public.restaurant_business_day(now())
    OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR (p_method IS NOT NULL AND p_method NOT IN ('cash','orange_money')) THEN
    RAISE EXCEPTION 'Compra inválida.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_lines) r(product_id uuid, category text, line_total numeric)
    WHERE r.line_total IS NULL OR NOT EXISTS (
      SELECT FROM jsonb_array_elements(list.lines) l WHERE (l->>'product_id')::uuid=r.product_id AND l->>'category'=r.category
    )
  ) OR (SELECT count(DISTINCT (r->>'product_id',r->>'category')) FROM jsonb_array_elements(p_lines) r) <> jsonb_array_length(p_lines) THEN
    RAISE EXCEPTION 'Confirma os artigos recebidos e o valor de cada linha.' USING ERRCODE='22023';
  END IF;
  IF p_method IS NULL AND NOT EXISTS (
    SELECT FROM public.restaurant_suppliers WHERE id=supplier AND business_id=p_business_id
      AND name <> 'Feira (pago na hora)'
  ) THEN
    RAISE EXCEPTION 'Escolhe o fornecedor para registar a dívida.' USING ERRCODE='22023';
  END IF;

  -- Reuse the existing purchase lock, ledger, stock, and payment rules.
  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_purchase:' || p_business_id,0));
  IF supplier IS NULL THEN
    SELECT id INTO supplier FROM public.restaurant_suppliers WHERE business_id=p_business_id AND name='Feira (pago na hora)' ORDER BY id LIMIT 1;
    IF supplier IS NULL THEN
      INSERT INTO public.restaurant_suppliers(business_id,name) VALUES (p_business_id,'Feira (pago na hora)') RETURNING id INTO supplier;
    END IF;
  END IF;
  IF EXISTS (SELECT FROM public.restaurant_purchases WHERE id=p_id) THEN
    RAISE EXCEPTION 'Referência de compra já utilizada.' USING ERRCODE='PT409';
  END IF;
  PERFORM public.record_restaurant_purchase(p_id,p_business_id,supplier,p_bought_on,p_lines,p_method);
  UPDATE public.restaurant_market_lists SET purchase_id=p_id, bought_on=p_bought_on, validated_at=now()
    WHERE id=p_id AND business_id=p_business_id;
  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_restaurant_market_list(uuid,uuid,date,jsonb,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_restaurant_market_list(uuid,uuid,date,jsonb,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_restaurant_market_list(uuid,uuid,date,jsonb,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.validate_restaurant_market_list(uuid,uuid,date,jsonb,uuid,text) TO authenticated;
