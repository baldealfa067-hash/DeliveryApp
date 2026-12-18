-- A daily closure is a separate, immutable snapshot; it does not close or
-- reassign a legacy shift that may span multiple business days.
CREATE TABLE public.ak_house_cashier_daily_closures (
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT
    CHECK (business_id = '68acd885-2cde-44c9-b174-2525a9091b7d'::uuid),
  operator_id uuid NOT NULL,
  day date NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  counted_cash numeric(12,0) NOT NULL CHECK (counted_cash BETWEEN 0 AND 999999999),
  counted_orange numeric(12,0) NOT NULL CHECK (counted_orange BETWEEN 0 AND 999999999),
  expected_cash numeric NOT NULL,
  expected_orange numeric NOT NULL,
  sale_count bigint NOT NULL,
  PRIMARY KEY (business_id, operator_id, day)
);
ALTER TABLE public.ak_house_cashier_daily_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ak_house_cashier_daily_closures FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.get_ak_house_cashier_daily_closure(p_business_id uuid, p_day date)
RETURNS TABLE (closed_at timestamptz, counted_cash numeric, counted_orange numeric,
  expected_cash numeric, expected_orange numeric, sale_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.closed_at,c.counted_cash,c.counted_orange,c.expected_cash,c.expected_orange,c.sale_count
  FROM public.ak_house_cashier_daily_closures c
  WHERE p_business_id = '68acd885-2cde-44c9-b174-2525a9091b7d'::uuid
    AND c.business_id = p_business_id AND c.day = p_day AND c.operator_id = (SELECT auth.uid())
    AND public.has_restaurant_permission(p_business_id, 'orders');
$$;

CREATE FUNCTION public.close_ak_house_cashier_day(p_business_id uuid,p_day date,p_cash numeric,p_orange numeric,
  p_expected_cash numeric,p_expected_orange numeric,p_expected_sales bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  previous public.ak_house_cashier_daily_closures%ROWTYPE;
  totals record;
BEGIN
  IF p_business_id IS DISTINCT FROM '68acd885-2cde-44c9-b174-2525a9091b7d'::uuid OR actor IS NULL
     OR NOT coalesce(public.has_restaurant_permission(p_business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  IF p_day IS NULL OR NOT isfinite(p_day) OR p_day >= public.restaurant_business_day(now())
     OR NOT coalesce(p_cash BETWEEN 0 AND 999999999 AND p_orange BETWEEN 0 AND 999999999
        AND trunc(p_cash)=p_cash AND trunc(p_orange)=p_orange,false) THEN
    RAISE EXCEPTION 'Data ou contagem inválida' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cashier_session:' || p_business_id, 0));
  SELECT * INTO previous FROM public.ak_house_cashier_daily_closures c
    WHERE c.business_id=p_business_id AND c.operator_id=actor AND c.day=p_day;
  IF FOUND THEN
    IF (previous.counted_cash,previous.counted_orange,previous.expected_cash,previous.expected_orange,previous.sale_count)
      IS NOT DISTINCT FROM (p_cash,p_orange,p_expected_cash,p_expected_orange,p_expected_sales) THEN RETURN; END IF;
    RAISE EXCEPTION 'Este dia já foi fechado.' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO STRICT totals FROM public.get_restaurant_cashier_day(p_business_id,p_day);
  IF (totals.cash,totals.orange,totals.sale_count) IS DISTINCT FROM (p_expected_cash,p_expected_orange,p_expected_sales) THEN
    RAISE EXCEPTION 'Os recebimentos mudaram. Revê os valores antes de fechar.' USING ERRCODE = 'PT409';
  END IF;
  IF totals.sale_count=0 AND totals.cash=0 AND totals.orange=0 AND totals.counted_cash IS NULL AND totals.counted_orange IS NULL THEN
    RAISE EXCEPTION 'Este dia não tem movimentos para fechar.' USING ERRCODE = 'PT409';
  END IF;
  INSERT INTO public.ak_house_cashier_daily_closures
    (business_id,operator_id,day,counted_cash,counted_orange,expected_cash,expected_orange,sale_count)
  VALUES(p_business_id,actor,p_day,p_cash,p_orange,totals.cash,totals.orange,totals.sale_count);
END;
$$;
REVOKE ALL ON FUNCTION public.get_ak_house_cashier_daily_closure(uuid,date),
  public.close_ak_house_cashier_day(uuid,date,numeric,numeric,numeric,numeric,bigint) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_ak_house_cashier_daily_closure(uuid,date),
  public.close_ak_house_cashier_day(uuid,date,numeric,numeric,numeric,numeric,bigint) TO authenticated;
