-- A cashier can read the reconciled shift for their restaurant, with no access
-- to the other financial reports or another cashier's reconciliation.
DO $$
DECLARE
  definition text := pg_get_functiondef('public.get_restaurant_sales_shift(uuid)'::regprocedure);
  updated text;
BEGIN
  updated := replace(definition,
    'NOT coalesce(public.has_restaurant_permission(p_business_id,''finance''),false)',
    'NOT (coalesce(public.has_restaurant_permission(p_business_id,''finance''),false)
      OR coalesce(public.has_restaurant_permission(p_business_id,''orders''),false))');
  IF updated = definition THEN RAISE EXCEPTION 'Sales shift permission anchor missing'; END IF;
  EXECUTE updated;
END;
$$;
