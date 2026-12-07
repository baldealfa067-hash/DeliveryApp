CREATE FUNCTION public.itudoo_ai_validate_period(p_business_id uuid, p_from date, p_to date)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id), false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_to < p_from OR p_to - p_from > 30 OR p_to > public.restaurant_business_day(now()) THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE='22023';
  END IF;
END;
$$;

CREATE FUNCTION public.itudoo_ai_supplier_summary(p_business_id uuid, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  RETURN (
    WITH purchases AS (
      SELECT p.* FROM public.restaurant_purchases p
      WHERE p.business_id=p_business_id AND p.purchased_on BETWEEN p_from AND p_to
        AND to_jsonb(p)->>'historical_description' IS NULL
    ), by_supplier AS (
      SELECT supplier_id, max(supplier_name) AS name, count(*) AS purchases, sum(total) AS amount
      FROM purchases GROUP BY supplier_id ORDER BY amount DESC,supplier_id LIMIT 20
    ), lines AS (
      SELECT item->>'product_id' AS product_id,item->>'name' AS name,item->>'unit' AS unit,
        coalesce(item->>'category','uncategorized') AS category,(item->>'subtotal')::numeric AS subtotal,
        (item->>'quantity')::numeric AS quantity,p.purchased_on
      FROM purchases p CROSS JOIN LATERAL jsonb_array_elements(p.lines) AS l(item)
    ), categories AS (
      SELECT category,sum(subtotal) AS amount FROM lines GROUP BY category
    ), products AS (
      SELECT product_id,max(name) AS name,unit,count(*) AS purchase_lines,sum(quantity) AS quantity,
        sum(subtotal) AS amount,sum(subtotal)/nullif(sum(quantity),0) AS average_unit_cost
      FROM lines GROUP BY product_id,unit ORDER BY purchase_lines DESC,product_id,unit LIMIT 20
    ), daily_costs AS (
      SELECT product_id,max(name) AS name,unit,purchased_on,sum(subtotal)/nullif(sum(quantity),0) AS average_unit_cost
      FROM lines GROUP BY product_id,unit,purchased_on ORDER BY purchased_on DESC,product_id,unit LIMIT 100
    )
    SELECT jsonb_build_object(
      'purchase_count',(SELECT count(*) FROM purchases),
      'purchases_total',coalesce((SELECT sum(total) FROM purchases),0),
      'payments_in_period',coalesce((SELECT sum(payment_amount) FROM public.restaurant_supplier_payments
        WHERE business_id=p_business_id AND recorded_at >= public.restaurant_business_day_start(p_from)
          AND recorded_at < public.restaurant_business_day_start(p_to+1)),0),
      'current_outstanding',coalesce((SELECT sum(total-paid_amount) FROM public.restaurant_purchases WHERE business_id=p_business_id),0),
      'partially_paid_purchases_in_period',(SELECT count(*) FROM purchases WHERE paid_amount>0 AND paid_amount<total),
      'by_supplier',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.amount DESC,s.supplier_id) FROM by_supplier s),'[]'::jsonb),
      'by_category',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.amount DESC,c.category) FROM categories c),'[]'::jsonb),
      'most_purchased_products',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.purchase_lines DESC,p.product_id,p.unit) FROM products p),'[]'::jsonb),
      'daily_unit_costs',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.purchased_on DESC,d.product_id,d.unit) FROM daily_costs d),'[]'::jsonb),
      'cost_history_limit',100,'ranking_limit',20
    )
  );
END;
$$;

CREATE FUNCTION public.itudoo_ai_customer_debt_summary(p_business_id uuid, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  RETURN (
    WITH debts AS (
      SELECT c.total,c.paid_amount,c.due_on,c.recorded_at,
        to_jsonb(c)->>'historical_on' IS NOT NULL AS historical
      FROM public.restaurant_customer_credit c WHERE c.business_id=p_business_id
    ), payments AS (
      SELECT public.restaurant_business_day(p.recorded_at) AS day,p.amount
      FROM public.restaurant_customer_credit_payments p
      WHERE p.business_id=p_business_id AND p.recorded_at >= public.restaurant_business_day_start(p_from)
        AND p.recorded_at < public.restaurant_business_day_start(p_to+1)
    ), daily AS (
      SELECT day,sum(amount) AS received FROM payments GROUP BY day
    )
    SELECT jsonb_build_object(
      'credit_sales',coalesce(sum(total) FILTER (WHERE NOT historical
        AND recorded_at >= public.restaurant_business_day_start(p_from) AND recorded_at < public.restaurant_business_day_start(p_to+1)),0),
      'payments_in_period',coalesce((SELECT sum(amount) FROM payments),0),
      'current_outstanding',coalesce(sum(total-paid_amount),0),
      'current_overdue',coalesce(sum(total-paid_amount) FILTER (WHERE due_on < public.restaurant_business_day(now())),0),
      'open_debt_count',count(*) FILTER (WHERE total>paid_amount),
      'overdue_debt_count',count(*) FILTER (WHERE total>paid_amount AND due_on<public.restaurant_business_day(now())),
      'daily_payments',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day) FROM daily d),'[]'::jsonb)
    ) FROM debts
  );
END;
$$;

CREATE FUNCTION public.itudoo_ai_employee_summary(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  RETURN (
    WITH employees AS (
      SELECT id FROM public.restaurant_employees WHERE business_id=p_business_id
    ), pay AS (
      SELECT p.* FROM public.restaurant_payroll_payments p JOIN employees e ON e.id=p.employee_id
    ), obligations AS (
      SELECT m.employee_id,m.month,m.amount,
        coalesce((SELECT sum(p.amount) FROM pay p WHERE p.employee_id=m.employee_id AND p.month=m.month),0) AS paid
      FROM public.restaurant_payroll_months m JOIN employees e ON e.id=m.employee_id
      WHERE m.month BETWEEN date_trunc('month',p_from)::date AND date_trunc('month',p_to)::date
    ), activity AS (
      SELECT employee_id,sum(amount) AS sales,sum(order_count) AS orders
      FROM jsonb_to_recordset(public.get_restaurant_pos_sales_window(p_business_id,
        public.restaurant_business_day_start(p_from),public.restaurant_business_day_start(p_to+1))->'rows')
        AS r(employee_id uuid,amount numeric,order_count bigint)
      GROUP BY employee_id
    )
    SELECT jsonb_build_object(
      'employee_count',(SELECT count(*) FROM employees),
      'registered_payroll',coalesce((SELECT sum(amount) FROM obligations),0),
      'pending_registered_payroll',coalesce((SELECT sum(greatest(amount-paid,0)) FROM obligations),0),
      'paid_in_period',coalesce((SELECT sum(amount) FROM pay WHERE paid_on BETWEEN p_from AND p_to),0),
      'payroll_obligation_month_basis',true,
      'attributed_sales',coalesce((SELECT sum(sales) FROM activity WHERE employee_id IS NOT NULL),0),
      'attributed_orders',coalesce((SELECT sum(orders) FROM activity WHERE employee_id IS NOT NULL),0),
      'unassigned_orders',coalesce((SELECT sum(orders) FROM activity WHERE employee_id IS NULL),0),
      'operator_activity',coalesce((SELECT jsonb_agg(jsonb_build_object('sales',a.sales,'orders',a.orders) ORDER BY a.sales DESC)
        FROM (SELECT sales,orders FROM activity WHERE employee_id IS NOT NULL ORDER BY sales DESC LIMIT 20) a),'[]'::jsonb)
    )
  );
END;
$$;

CREATE FUNCTION public.itudoo_ai_cash_summary(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  RETURN (
    WITH days AS (
      SELECT p_from+n AS day FROM generate_series(0,p_to-p_from) g(n)
    ), active_operator AS (
      SELECT d.day,c.cash,c.orange,c.expected_cash,c.expected_orange,c.counted_cash,c.counted_orange
      FROM days d CROSS JOIN LATERAL public.get_restaurant_cashier_day(p_business_id,d.day) c
    )
    SELECT jsonb_build_object(
      'scope','signed_in_cashier',
      'cash_receipts',coalesce(sum(cash),0),'orange_money_receipts',coalesce(sum(orange),0),
      'closed_days',count(*) FILTER (WHERE counted_cash IS NOT NULL AND counted_orange IS NOT NULL),
      'cash_difference',sum(counted_cash-expected_cash),
      'orange_money_difference',sum(counted_orange-expected_orange),
      'opening_balance_available',false,
      'business_supplier_payments',coalesce((SELECT sum(payment_amount) FROM public.restaurant_supplier_payments
        WHERE business_id=p_business_id AND recorded_at>=public.restaurant_business_day_start(p_from)
          AND recorded_at<public.restaurant_business_day_start(p_to+1)),0),
      'business_payroll_payments',coalesce((SELECT sum(p.amount) FROM public.restaurant_payroll_payments p
        JOIN public.restaurant_employees e ON e.id=p.employee_id
        WHERE e.business_id=p_business_id AND p.paid_on BETWEEN p_from AND p_to),0),
      'business_withdrawals',coalesce((SELECT sum(amount) FROM public.restaurant_expenses
        WHERE business_id=p_business_id AND kind='withdrawal' AND spent_on BETWEEN p_from AND p_to),0),
      'days',coalesce(jsonb_agg(to_jsonb(active_operator) ORDER BY day),'[]'::jsonb)
    ) FROM active_operator
  );
END;
$$;

CREATE FUNCTION public.itudoo_ai_profit_summary(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE f jsonb;
DECLARE covered boolean;
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  f := public.get_restaurant_finance_period(p_business_id,p_from,p_to);
  covered := coalesce((f->>'sales_count')::bigint>0 AND (f->>'unresolved')::bigint=0,false);
  RETURN jsonb_build_object(
    'revenue',f->'sales','sales_count',f->'sales_count',
    'costs_complete',covered,'sales_without_cost',f->'unresolved','known_cost',f->'known_cost',
    'gross_profit',CASE WHEN covered THEN (f->>'sales')::numeric-(f->>'known_cost')::numeric END,
    'gross_margin_percent',CASE WHEN covered THEN round(100*((f->>'sales')::numeric-(f->>'known_cost')::numeric)
      /nullif((f->>'sales')::numeric,0),2) END,
    'operating_expenses',f->'operating','payroll_paid',f->'payroll_paid','commissions',f->'commissions',
    'estimated_operating_result',CASE WHEN covered THEN f->'result' END,'source','get_restaurant_finance_period'
  );
END;
$$;

CREATE FUNCTION public.itudoo_ai_sales_breakdown(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  RETURN (
    WITH sales AS (
      SELECT r.sold_at,r.order_count,r.amount
      FROM jsonb_to_recordset(public.get_restaurant_pos_sales_window(p_business_id,
        public.restaurant_business_day_start(p_from),public.restaurant_business_day_start(p_to+1))->'rows')
        AS r(sold_at timestamptz,order_count bigint,amount numeric)
    ), daily AS (
      SELECT public.restaurant_business_day(sold_at) AS day,sum(order_count) AS orders,sum(amount) AS revenue
      FROM sales WHERE sold_at IS NOT NULL GROUP BY 1
    ), hourly AS (
      SELECT extract(hour FROM sold_at AT TIME ZONE 'Africa/Bissau')::integer AS hour,
        sum(order_count) AS orders,sum(amount) AS revenue
      FROM sales WHERE sold_at IS NOT NULL GROUP BY 1
    )
    SELECT jsonb_build_object(
      'daily',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day) FROM daily d),'[]'::jsonb),
      'hourly',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.hour) FROM hourly h),'[]'::jsonb))
  );
END;
$$;

CREATE FUNCTION public.itudoo_ai_business_report(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE sales jsonb;
DECLARE previous_sales jsonb;
DECLARE stock jsonb;
DECLARE debt jsonb;
DECLARE profit jsonb;
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  sales := public.itudoo_ai_sales_summary(p_business_id,public.restaurant_business_day_start(p_from),public.restaurant_business_day_start(p_to+1));
  previous_sales := public.itudoo_ai_sales_summary(p_business_id,
    public.restaurant_business_day_start(p_from-(p_to-p_from+1)),public.restaurant_business_day_start(p_from));
  stock := public.itudoo_ai_stock_summary(p_business_id);
  debt := public.itudoo_ai_customer_debt_summary(p_business_id,p_from,p_to);
  profit := public.itudoo_ai_profit_summary(p_business_id,p_from,p_to);
  RETURN jsonb_build_object(
    'currency','XOF','timezone','Africa/Bissau','period_start',p_from,'period_end',p_to,
    'sales',sales,'previous_sales',previous_sales,
    'sales_breakdown',public.itudoo_ai_sales_breakdown(p_business_id,p_from,p_to),'expenses',public.itudoo_ai_expenses_summary(p_business_id,p_from,p_to),
    'stock',stock,'suppliers',public.itudoo_ai_supplier_summary(p_business_id,p_from,p_to),'customer_debt',debt,
    'employees',public.itudoo_ai_employee_summary(p_business_id,p_from,p_to),'cash',public.itudoo_ai_cash_summary(p_business_id,p_from,p_to),
    'profit',profit,
    'alerts',jsonb_build_object('out_of_stock',stock->'out_of_stock_products','overdue_debts',debt->'overdue_debt_count',
      'sales_without_cost',profit->'sales_without_cost')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.itudoo_ai_validate_period(uuid,date,date),
  public.itudoo_ai_supplier_summary(uuid,date,date), public.itudoo_ai_customer_debt_summary(uuid,date,date),
  public.itudoo_ai_employee_summary(uuid,date,date), public.itudoo_ai_cash_summary(uuid,date,date),
  public.itudoo_ai_profit_summary(uuid,date,date), public.itudoo_ai_sales_breakdown(uuid,date,date),
  public.itudoo_ai_business_report(uuid,date,date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_validate_period(uuid,date,date),
  public.itudoo_ai_supplier_summary(uuid,date,date), public.itudoo_ai_customer_debt_summary(uuid,date,date),
  public.itudoo_ai_employee_summary(uuid,date,date), public.itudoo_ai_cash_summary(uuid,date,date),
  public.itudoo_ai_profit_summary(uuid,date,date), public.itudoo_ai_sales_breakdown(uuid,date,date),
  public.itudoo_ai_business_report(uuid,date,date) TO authenticated;
