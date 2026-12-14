-- An amount handed to the shopper, not an expense or a supplier payment.
ALTER TABLE public.restaurant_market_lists
  ADD COLUMN cash_handed numeric(12,0)
  CHECK (cash_handed BETWEEN 0 AND 999999999);

CREATE FUNCTION public.save_restaurant_market_list_cash(
  p_id uuid, p_business_id uuid, p_planned_on date, p_lines jsonb,
  p_supplier_id uuid DEFAULT NULL, p_cash_handed numeric DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_cash_handed IS NOT NULL AND NOT (
    p_cash_handed BETWEEN 0 AND 999999999 AND p_cash_handed=trunc(p_cash_handed)
  ) THEN
    RAISE EXCEPTION 'Indica o dinheiro entregue em francos inteiros.' USING ERRCODE='22023';
  END IF;
  -- The existing save keeps the row locked and rejects validated fichas.
  saved := public.save_restaurant_market_list(p_id,p_business_id,p_planned_on,p_lines,p_supplier_id);
  UPDATE public.restaurant_market_lists SET cash_handed=p_cash_handed
    WHERE business_id=p_business_id AND id=saved AND validated_at IS NULL;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.save_restaurant_market_list_cash(uuid,uuid,date,jsonb,uuid,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_restaurant_market_list_cash(uuid,uuid,date,jsonb,uuid,numeric) TO authenticated;
