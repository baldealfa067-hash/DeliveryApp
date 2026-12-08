-- Credit-linked orders stay linked to the sale and debt records, while the
-- restaurant's operational order list is reserved for its other orders.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.get_business_orders(uuid,text)'::regprocedure);
  anchor constant text := 'WHERE o.business_id = p_business_id';
BEGIN
  IF strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'Missing business filter in get_business_orders';
  END IF;
  EXECUTE replace(definition, anchor, anchor || chr(10) || $filter$    AND NOT EXISTS (
      SELECT 1 FROM public.restaurant_customer_credit_orders AS credit_order
      WHERE credit_order.order_id = o.id
    )$filter$);
END;
$migration$;
