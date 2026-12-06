ALTER TABLE public.restaurant_expenses DROP CONSTRAINT restaurant_expenses_kind_check;
ALTER TABLE public.restaurant_expenses ADD CONSTRAINT restaurant_expenses_kind_check
  CHECK (kind IN ('operational', 'personal', 'withdrawal'));

-- Product categories describe purchases. Direct expenses are reported by their type.
CREATE FUNCTION public.get_restaurant_monthly_outflows(p_business_id uuid, p_month date)
RETURNS TABLE(kind text, category text, amount numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH period AS (
    SELECT date_trunc('month', p_month)::date AS start_day,
           (date_trunc('month', p_month) + interval '1 month')::date AS end_day
  ), outflows AS (
    SELECT 'purchase'::text AS kind, coalesce(item.value->>'category','uncategorized') AS category,
           (item.value->>'subtotal')::numeric AS amount
    FROM public.restaurant_purchases p CROSS JOIN period
    CROSS JOIN LATERAL jsonb_array_elements(p.lines) AS item(value)
    WHERE p.business_id=p_business_id AND p.purchased_on >= start_day AND p.purchased_on < end_day
    UNION ALL
    SELECT e.kind, NULL::text, e.amount
    FROM public.restaurant_expenses e CROSS JOIN period
    WHERE e.business_id=p_business_id AND e.spent_on >= start_day AND e.spent_on < end_day
  )
  SELECT o.kind, o.category, sum(o.amount)
  FROM outflows o GROUP BY o.kind, o.category
  ORDER BY o.kind, sum(o.amount) DESC, o.category;
$$;
REVOKE ALL ON FUNCTION public.get_restaurant_monthly_outflows(uuid,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_restaurant_monthly_outflows(uuid,date) TO authenticated;
CREATE FUNCTION public.get_restaurant_finance_period(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_to IS NULL OR p_to>public.restaurant_business_day(now()) OR p_from>p_to THEN
    RAISE EXCEPTION 'Data inválida' USING ERRCODE='22023';
  END IF;
  RETURN (
    WITH bounds AS (
      SELECT coalesce(public.restaurant_business_day_start(p_from),'-infinity'::timestamptz) AS start_at, public.restaurant_business_day_start(p_to+1) AS end_at,
        coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id), '-infinity'::timestamptz) AS sales_start
    ), sales AS (
      SELECT coalesce(sum(s.amount),0) AS revenue,coalesce(sum(s.order_count),0) AS order_count
      FROM public.restaurant_recorded_sales(p_business_id) s CROSS JOIN bounds b
      WHERE s.sold_at >= b.start_at AND s.sold_at < b.end_at
    ), costs AS (
      SELECT coalesce(sum(c.total_cost),0) AS known_cost,count(c.total_cost) AS complete_count
      FROM public.restaurant_order_costs c JOIN public.orders o ON o.id=c.order_id CROSS JOIN bounds b
      WHERE c.business_id=p_business_id AND c.recorded_at >= greatest(b.start_at,b.sales_start) AND c.recorded_at < b.end_at
        AND o.status IN ('concluido','entregue')
    ), marginal AS (
      SELECT line.value->>'name' AS name, line.value->>'menu_item_id' AS menu_item,
        sum((line.value->>'revenue')::numeric) AS revenue,
        CASE WHEN bool_and(line.value->>'cost' IS NOT NULL) THEN sum((line.value->>'cost')::numeric) END AS cost
      FROM public.restaurant_order_costs c JOIN public.orders o ON o.id=c.order_id CROSS JOIN bounds b
      CROSS JOIN LATERAL jsonb_array_elements(c.lines) AS line(value)
      WHERE c.business_id=p_business_id AND c.recorded_at >= greatest(b.start_at,b.sales_start) AND c.recorded_at < b.end_at
        AND o.status IN ('concluido','entregue')
      GROUP BY 1,2
    ), expenses AS (
      SELECT coalesce(sum(amount) FILTER (WHERE kind='operational'),0) AS operating,
        coalesce(sum(amount) FILTER (WHERE kind='personal'),0) AS personal,
        coalesce(sum(amount) FILTER (WHERE kind='withdrawal'),0) AS withdrawals
      FROM public.restaurant_expenses WHERE business_id=p_business_id AND (p_from IS NULL OR spent_on>=p_from) AND spent_on<=p_to
    ), purchases AS (
      SELECT coalesce(sum(total),0) AS total,coalesce(sum(consumable_total),0) AS consumables
      FROM public.restaurant_purchases WHERE business_id=p_business_id AND (p_from IS NULL OR purchased_on>=p_from) AND purchased_on<=p_to
    ), fees AS (
      SELECT coalesce(sum(l.amount),0) AS total
      FROM public.ledger_entries l CROSS JOIN bounds b
      WHERE l.business_id=p_business_id AND l.entry_type='comissao_restaurante'
        AND l.created_at >= greatest(b.start_at,b.sales_start) AND l.created_at < b.end_at
    ), receipts AS (
      SELECT coalesce(sum(r.total-v.void_amount),0) AS received
      FROM public.restaurant_order_receipts r CROSS JOIN bounds b
      CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v
      WHERE r.business_id=p_business_id AND r.recorded_at >= greatest(b.start_at,b.sales_start)
        AND r.recorded_at < b.end_at
    ), credit_payments AS (
      SELECT coalesce(sum(p.amount),0) AS received
      FROM public.restaurant_customer_credit_payments p CROSS JOIN bounds b
      WHERE p.business_id=p_business_id AND p.recorded_at >= greatest(b.start_at,b.sales_start)
        AND p.recorded_at < b.end_at
    ), outstanding AS (
      SELECT coalesce(sum(c.total-c.paid_amount),0) AS balance
      FROM public.restaurant_customer_credit c CROSS JOIN bounds b
      WHERE c.business_id=p_business_id AND c.recorded_at >= greatest(b.start_at,b.sales_start)
        AND c.recorded_at < b.end_at
    )
    SELECT jsonb_build_object('sales',sales.revenue,'sales_count',sales.order_count,
      'purchases',purchases.total,'consumables',purchases.consumables,'operating',expenses.operating,
      'personal',expenses.personal,'withdrawals',expenses.withdrawals,
      'received',receipts.received+credit_payments.received,'outstanding',outstanding.balance,'commissions',fees.total,'known_cost',costs.known_cost,
      'unresolved',greatest(sales.order_count-costs.complete_count,0),
      'result',CASE WHEN sales.order_count=costs.complete_count
        THEN sales.revenue-costs.known_cost-expenses.operating-purchases.consumables-fees.total END,
      'items',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.name,m.menu_item) FROM marginal m),'[]'::jsonb))
    FROM sales CROSS JOIN costs CROSS JOIN expenses CROSS JOIN purchases CROSS JOIN fees
      CROSS JOIN receipts CROSS JOIN credit_payments CROSS JOIN outstanding
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_finance_period(uuid,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_restaurant_finance_period(uuid,date,date) TO authenticated;
