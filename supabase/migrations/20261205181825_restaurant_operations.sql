ALTER TABLE public.restaurant_products
  ADD COLUMN track_inventory boolean NOT NULL DEFAULT false,
  ADD COLUMN average_unit_cost numeric(15,4) CHECK (average_unit_cost >= 0),
  ADD COLUMN inventory_qty numeric(15,3) NOT NULL DEFAULT 0 CHECK (inventory_qty >= 0);
GRANT UPDATE (track_inventory) ON public.restaurant_products TO authenticated;
REVOKE INSERT ON public.restaurant_products FROM authenticated;
GRANT INSERT (business_id,name,unit,kind,menu_item_id,track_inventory) ON public.restaurant_products TO authenticated;

CREATE TABLE public.restaurant_suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  phone text CHECK (char_length(phone) <= 40),
  UNIQUE (business_id,id)
);

CREATE TABLE public.restaurant_purchases (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  supplier_name text NOT NULL,
  purchased_on date NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL,
  lines jsonb NOT NULL,
  total numeric(15,0) NOT NULL CHECK (total >= 0),
  consumable_total numeric(15,0) NOT NULL CHECK (consumable_total BETWEEN 0 AND total),
  paid_amount numeric(15,0) NOT NULL CHECK (paid_amount BETWEEN 0 AND total),
  FOREIGN KEY (business_id,supplier_id) REFERENCES public.restaurant_suppliers(business_id,id) ON DELETE CASCADE
);

CREATE TABLE public.restaurant_supplier_payments (
  id uuid PRIMARY KEY,
  purchase_id uuid NOT NULL REFERENCES public.restaurant_purchases(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  payment_amount numeric(15,0) NOT NULL CHECK (payment_amount > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('cash','orange_money')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL
);

CREATE TABLE public.restaurant_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  spent_on date NOT NULL DEFAULT public.restaurant_business_day(now()),
  kind text NOT NULL CHECK (kind IN ('operational','personal')),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 300),
  amount numeric(13,0) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('cash','orange_money')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL DEFAULT auth.uid()
);

CREATE TABLE public.restaurant_inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.restaurant_products(id) ON DELETE CASCADE,
  purchase_id uuid REFERENCES public.restaurant_purchases(id) DEFERRABLE INITIALLY DEFERRED,
  delta numeric(15,3) NOT NULL CHECK (delta <> 0),
  reason text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['restaurant_suppliers','restaurant_purchases','restaurant_supplier_payments','restaurant_expenses','restaurant_inventory_movements']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', relation);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', relation);
    EXECUTE format('CREATE POLICY restaurant_owner_reads ON public.%I FOR SELECT TO authenticated USING (public.is_business_owner(business_id))', relation);
  END LOOP;
END;
$$;

GRANT INSERT (business_id,name,phone) ON public.restaurant_suppliers TO authenticated;
GRANT UPDATE (name,phone) ON public.restaurant_suppliers TO authenticated;
CREATE POLICY restaurant_owner_creates_suppliers ON public.restaurant_suppliers
  FOR INSERT TO authenticated WITH CHECK (public.is_business_owner(business_id));
CREATE POLICY restaurant_owner_updates_suppliers ON public.restaurant_suppliers
  FOR UPDATE TO authenticated USING (public.is_business_owner(business_id))
  WITH CHECK (public.is_business_owner(business_id));
GRANT INSERT (business_id,spent_on,kind,description,amount,payment_method) ON public.restaurant_expenses TO authenticated;
CREATE POLICY restaurant_owner_records_expenses ON public.restaurant_expenses
  FOR INSERT TO authenticated WITH CHECK (public.is_business_owner(business_id) AND recorded_by=auth.uid()
    AND spent_on <= public.restaurant_business_day(now()));

CREATE INDEX restaurant_purchases_business_date_idx ON public.restaurant_purchases(business_id,purchased_on DESC);
CREATE INDEX restaurant_expenses_business_date_idx ON public.restaurant_expenses(business_id,spent_on DESC);
CREATE INDEX restaurant_supplier_payments_business_date_idx ON public.restaurant_supplier_payments(business_id,recorded_at DESC);
CREATE INDEX restaurant_inventory_movements_product_date_idx ON public.restaurant_inventory_movements(business_id,product_id,recorded_at DESC);

CREATE FUNCTION public.record_restaurant_purchase(
  p_id uuid, p_business_id uuid, p_supplier_id uuid, p_date date, p_lines jsonb, p_method text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  supplier public.restaurant_suppliers%ROWTYPE;
  product public.restaurant_products%ROWTYPE;
  menu public.menu_items%ROWTYPE;
  item record;
  amount numeric := 0;
  consumables numeric := 0;
  snapshot jsonb := '[]';
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR p_date IS NULL OR p_date > public.restaurant_business_day(now())
    OR (p_method IS NOT NULL AND p_method NOT IN ('cash','orange_money'))
    OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Compra inválida.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Adiciona de 1 a 100 artigos.' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_purchase:' || p_business_id,0));
  IF EXISTS (SELECT 1 FROM public.restaurant_purchases WHERE id=p_id AND business_id=p_business_id) THEN RETURN; END IF;
  SELECT * INTO supplier FROM public.restaurant_suppliers WHERE business_id=p_business_id AND id=p_supplier_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fornecedor inválido.' USING ERRCODE='22023'; END IF;

  FOR item IN SELECT * FROM jsonb_to_recordset(p_lines) AS l(product_id uuid,quantity numeric,unit_cost numeric)
    ORDER BY product_id
  LOOP
    IF NOT coalesce(item.quantity > 0 AND item.quantity <= 999999
      AND item.quantity=round(item.quantity,3) AND item.unit_cost BETWEEN 0 AND 99999999
      AND item.unit_cost=round(item.unit_cost,2),false) THEN
      RAISE EXCEPTION 'Quantidade ou custo inválido.' USING ERRCODE='22023';
    END IF;
    SELECT * INTO product FROM public.restaurant_products WHERE business_id=p_business_id AND id=item.product_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto inválido.' USING ERRCODE='22023'; END IF;

    amount := amount + round(item.quantity*item.unit_cost);
    IF product.kind='consumable' THEN consumables := consumables + round(item.quantity*item.unit_cost); END IF;
    snapshot := snapshot || jsonb_build_array(jsonb_build_object(
      'product_id',product.id,'name',product.name,'unit',product.unit,'kind',product.kind,
      'quantity',item.quantity,'unit_cost',item.unit_cost,'subtotal',round(item.quantity*item.unit_cost)
    ));

    IF product.menu_item_id IS NOT NULL THEN
      SELECT * INTO menu FROM public.menu_items WHERE business_id=p_business_id AND id=product.menu_item_id FOR UPDATE NOWAIT;
    ELSE
      menu := NULL;
    END IF;
    IF menu.id IS NOT NULL AND menu.track_stock THEN
      IF item.quantity <> trunc(item.quantity) THEN
        RAISE EXCEPTION 'Um artigo com stock de venda precisa de uma quantidade inteira na unidade de venda.' USING ERRCODE='22023';
      END IF;
      PERFORM public.set_menu_item_stock(menu.id,coalesce(menu.stock_qty,0) + item.quantity::int,true,'Entrada por compra');
      UPDATE public.restaurant_products SET average_unit_cost = CASE
        WHEN coalesce(menu.stock_qty,0)=0 THEN item.unit_cost
        WHEN product.average_unit_cost IS NOT NULL THEN
          (menu.stock_qty*product.average_unit_cost + item.quantity*item.unit_cost)/(menu.stock_qty+item.quantity)
        ELSE NULL END
      WHERE id=product.id;
    ELSIF product.track_inventory THEN
      UPDATE public.restaurant_products SET inventory_qty=inventory_qty + item.quantity WHERE id=product.id;
    ELSE
      CONTINUE;
    END IF;
    INSERT INTO public.restaurant_inventory_movements(business_id,product_id,purchase_id,delta,reason,recorded_by)
    VALUES (p_business_id,product.id,p_id,item.quantity,'Entrada por compra',auth.uid());
  END LOOP;

  INSERT INTO public.restaurant_purchases(id,business_id,supplier_id,supplier_name,purchased_on,recorded_by,lines,total,consumable_total,paid_amount)
  VALUES(p_id,p_business_id,p_supplier_id,supplier.name,p_date,auth.uid(),snapshot,amount,consumables,CASE WHEN p_method IS NULL THEN 0 ELSE amount END);
  IF p_method IS NOT NULL AND amount > 0 THEN
    INSERT INTO public.restaurant_supplier_payments(id,purchase_id,business_id,payment_amount,payment_method,recorded_by)
    VALUES(p_id,p_id,p_business_id,amount,p_method,auth.uid());
  END IF;
END;
$$;

CREATE FUNCTION public.pay_restaurant_supplier(p_id uuid,p_purchase_id uuid,p_amount numeric,p_method text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE purchase public.restaurant_purchases%ROWTYPE;
BEGIN
  SELECT * INTO purchase FROM public.restaurant_purchases WHERE id=p_purchase_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(purchase.business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.restaurant_supplier_payments WHERE id=p_id AND purchase_id=p_purchase_id) THEN RETURN; END IF;
  IF p_id IS NULL OR p_method IS NULL OR p_method NOT IN ('cash','orange_money')
    OR NOT coalesce(p_amount BETWEEN 1 AND purchase.total-purchase.paid_amount AND p_amount=trunc(p_amount),false) THEN
    RAISE EXCEPTION 'Valor de pagamento inválido.' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.restaurant_supplier_payments(id,purchase_id,business_id,payment_amount,payment_method,recorded_by)
  VALUES(p_id,p_purchase_id,purchase.business_id,p_amount,p_method,auth.uid());
  UPDATE public.restaurant_purchases SET paid_amount=paid_amount+p_amount WHERE id=p_purchase_id;
END;
$$;

CREATE FUNCTION public.adjust_restaurant_inventory(p_product_id uuid,p_delta numeric,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  product public.restaurant_products%ROWTYPE;
  menu public.menu_items%ROWTYPE;
BEGIN
  SELECT * INTO product FROM public.restaurant_products WHERE id=p_product_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(product.business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF NOT coalesce(p_delta <> 0 AND abs(p_delta)<=999999 AND p_delta=round(p_delta,3)
    AND char_length(btrim(p_reason)) BETWEEN 1 AND 300,false) THEN
    RAISE EXCEPTION 'Ajuste inválido.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO menu FROM public.menu_items WHERE business_id=product.business_id AND id=product.menu_item_id FOR UPDATE NOWAIT;
  IF FOUND AND menu.track_stock THEN
    IF p_delta<>trunc(p_delta) THEN RAISE EXCEPTION 'Indica uma quantidade inteira.' USING ERRCODE='22023'; END IF;
    PERFORM public.set_menu_item_stock(menu.id,coalesce(menu.stock_qty,0)+p_delta::int,true,btrim(p_reason));
    IF p_delta > 0 THEN UPDATE public.restaurant_products SET average_unit_cost=NULL WHERE id=product.id; END IF;
  ELSIF product.track_inventory AND product.inventory_qty+p_delta >= 0 THEN
    UPDATE public.restaurant_products SET inventory_qty=inventory_qty+p_delta WHERE id=product.id;
  ELSE
    RAISE EXCEPTION 'Ativa o controlo de stock e verifica a quantidade disponível.' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.restaurant_inventory_movements(business_id,product_id,delta,reason,recorded_by)
  VALUES(product.business_id,p_product_id,p_delta,btrim(p_reason),auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.record_restaurant_purchase(uuid,uuid,uuid,date,jsonb,text),
  public.pay_restaurant_supplier(uuid,uuid,numeric,text), public.adjust_restaurant_inventory(uuid,numeric,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_restaurant_purchase(uuid,uuid,uuid,date,jsonb,text),
  public.pay_restaurant_supplier(uuid,uuid,numeric,text), public.adjust_restaurant_inventory(uuid,numeric,text) TO authenticated;
CREATE TABLE public.restaurant_customer_credit (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  customer_name text NOT NULL CHECK (char_length(btrim(customer_name)) BETWEEN 1 AND 120),
  customer_phone text NOT NULL CHECK (customer_phone ~ '^[+]?[0-9]{7,15}$'),
  due_on date,
  total numeric(13,0) NOT NULL CHECK (total > 0),
  paid_amount numeric(13,0) NOT NULL DEFAULT 0 CHECK (paid_amount BETWEEN 0 AND total),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL
);
CREATE TABLE public.restaurant_customer_credit_orders (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  credit_id uuid NOT NULL REFERENCES public.restaurant_customer_credit(id) ON DELETE CASCADE
);
CREATE TABLE public.restaurant_customer_credit_payments (
  id uuid PRIMARY KEY,
  credit_id uuid NOT NULL REFERENCES public.restaurant_customer_credit(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  amount numeric(13,0) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','orange_money')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL
);
CREATE INDEX restaurant_credit_business_date_idx ON public.restaurant_customer_credit(business_id,recorded_at DESC);
CREATE INDEX restaurant_credit_orders_credit_idx ON public.restaurant_customer_credit_orders(credit_id);
CREATE INDEX restaurant_credit_payments_cashier_idx ON public.restaurant_customer_credit_payments(business_id,recorded_by,recorded_at);

ALTER TABLE public.restaurant_customer_credit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_customer_credit_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_customer_credit_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_customer_credit, public.restaurant_customer_credit_orders,
  public.restaurant_customer_credit_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.restaurant_customer_credit, public.restaurant_customer_credit_payments TO authenticated;
CREATE POLICY restaurant_team_reads_credit ON public.restaurant_customer_credit
  FOR SELECT TO authenticated USING (public.has_restaurant_permission(business_id,'orders'));
CREATE POLICY restaurant_team_reads_credit_payments ON public.restaurant_customer_credit_payments
  FOR SELECT TO authenticated USING (public.has_restaurant_permission(business_id,'orders'));

DO $$
DECLARE
  definition text;
  updated text;
BEGIN
  definition := pg_get_functiondef('public.update_order_status(uuid,text,text,integer)'::regprocedure);
  updated := replace(definition,
    'AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders WHERE order_id = p_order_id) THEN',
    'AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders WHERE order_id = p_order_id)
    AND NOT EXISTS (SELECT 1 FROM public.restaurant_customer_credit_orders WHERE order_id=p_order_id) THEN');
  IF updated=definition THEN RAISE EXCEPTION 'Unexpected checkout transition'; END IF;
  definition := updated;
  updated := replace(definition, '    IF NOT (p_new_status = ANY (v_allowed))',
    '    IF NOT (p_new_status = ANY (v_allowed))
       AND NOT (p_new_status = ''concluido'' AND v_is_owner AND v_consumption IN (''comer_no_local'',''para_levar'')
         AND v_current_status IN (''novo'',''confirmado'',''em_preparacao'',''na_cozinha'')
         AND EXISTS (SELECT 1 FROM public.restaurant_customer_credit_orders WHERE order_id=p_order_id))');
  IF updated=definition THEN RAISE EXCEPTION 'Unexpected order transition'; END IF;
  EXECUTE updated;

  definition := pg_get_functiondef('public.void_restaurant_order(uuid,text,boolean)'::regprocedure);
  updated := replace(definition,
    '  IF target.status=''cancelado'' THEN',
    '  IF EXISTS (SELECT 1 FROM public.restaurant_customer_credit_orders WHERE order_id=p_order_id) THEN
    RAISE EXCEPTION ''Este pedido está associado a uma venda a crédito.'' USING ERRCODE=''PT409'';
  END IF;
  IF target.status=''cancelado'' THEN');
  IF updated=definition THEN RAISE EXCEPTION 'Unexpected order cancellation'; END IF;
  EXECUTE updated;
END;
$$;

CREATE FUNCTION public.record_restaurant_customer_credit(
  p_id uuid,p_business_id uuid,p_order_ids uuid[],p_total numeric,p_name text,p_phone text,p_due date DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  anchor public.orders%ROWTYPE;
  member public.orders%ROWTYPE;
  members uuid[] := '{}';
  requested uuid[] := ARRAY(SELECT id FROM unnest(p_order_ids) AS ids(id) ORDER BY id);
  amount numeric := 0;
  phone text := regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g');
  member_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR cardinality(requested) NOT BETWEEN 1 AND 100
    OR NOT coalesce(char_length(btrim(p_name)) BETWEEN 1 AND 120 AND phone ~ '^[+]?[0-9]{7,15}$',false) THEN
    RAISE EXCEPTION 'Indica o nome e um número de telefone válido.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || p_business_id,0));
  IF EXISTS (SELECT 1 FROM public.restaurant_customer_credit WHERE id=p_id AND business_id=p_business_id AND recorded_by=auth.uid()) THEN RETURN; END IF;

  FOR member IN SELECT * FROM public.orders WHERE business_id=p_business_id AND id=ANY(requested) ORDER BY id FOR UPDATE
  LOOP
    IF member.source IS DISTINCT FROM 'manual' OR member.consumption_option NOT IN ('comer_no_local','para_levar')
      OR (member.consumption_option='comer_no_local' AND member.table_number IS NULL)
      OR member.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
      OR member.payment_status IS DISTINCT FROM 'pendente' OR member.payment_method='online'
      OR member.payment_proof_url IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.restaurant_receipt_orders WHERE order_id=member.id)
      OR EXISTS (SELECT 1 FROM public.restaurant_customer_credit_orders WHERE order_id=member.id) THEN
      RAISE EXCEPTION 'O pedido já foi alterado ou fechado.' USING ERRCODE='PT409';
    END IF;
    IF anchor.id IS NULL THEN
      anchor := member;
    ELSIF anchor.restaurant_group_id IS NULL OR anchor.restaurant_group_id IS DISTINCT FROM member.restaurant_group_id
      OR anchor.table_number IS DISTINCT FROM member.table_number OR anchor.consumption_option IS DISTINCT FROM member.consumption_option THEN
      RAISE EXCEPTION 'Seleciona pedidos da mesma conta.' USING ERRCODE='PT409';
    END IF;
    members := array_append(members,member.id);
    amount := amount + member.total;
  END LOOP;
  IF members IS DISTINCT FROM requested OR amount IS DISTINCT FROM p_total OR amount <= 0 THEN
    RAISE EXCEPTION 'A conta mudou. Revê o total.' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.restaurant_customer_credit(id,business_id,customer_name,customer_phone,due_on,total,recorded_by)
  VALUES(p_id,p_business_id,btrim(p_name),phone,p_due,amount,auth.uid());
  INSERT INTO public.restaurant_customer_credit_orders(order_id,credit_id)
    SELECT id,p_id FROM unnest(members) AS ids(id);

  FOREACH member_id IN ARRAY members LOOP
    PERFORM public.update_order_status(member_id,'concluido','Venda registada a crédito',NULL);
  END LOOP;
END;
$$;

CREATE FUNCTION public.pay_restaurant_customer_credit(p_id uuid,p_credit_id uuid,p_amount numeric,p_method text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE credit public.restaurant_customer_credit%ROWTYPE;
BEGIN
  SELECT * INTO credit FROM public.restaurant_customer_credit WHERE id=p_credit_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(credit.business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.restaurant_customer_credit_payments WHERE id=p_id AND credit_id=p_credit_id AND recorded_by=auth.uid()) THEN RETURN; END IF;
  IF p_id IS NULL OR p_method IS NULL OR p_method NOT IN ('cash','orange_money')
    OR NOT coalesce(p_amount BETWEEN 1 AND credit.total-credit.paid_amount AND p_amount=trunc(p_amount),false) THEN
    RAISE EXCEPTION 'Valor de pagamento inválido.' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.restaurant_customer_credit_payments(id,credit_id,business_id,amount,method,recorded_by)
  VALUES(p_id,p_credit_id,credit.business_id,p_amount,p_method,auth.uid());
  UPDATE public.restaurant_customer_credit SET paid_amount=paid_amount+p_amount WHERE id=p_credit_id;
  IF credit.paid_amount+p_amount=credit.total THEN
    UPDATE public.orders SET payment_status='validado'
    WHERE id IN (SELECT order_id FROM public.restaurant_customer_credit_orders WHERE credit_id=p_credit_id);
  END IF;
END;
$$;

-- A sale on credit enters sales on completion. Only actual receipts enter
-- the cashier's money count, on the date and user that took the payment.
CREATE OR REPLACE FUNCTION public.get_restaurant_cashier_day(p_business_id uuid,p_day date)
RETURNS TABLE(sale_count bigint,cash numeric,orange numeric,counted_cash numeric,counted_orange numeric,
  expected_cash numeric,expected_orange numeric,expected_sales bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH received AS (
    SELECT r.method, r.total-v.void_amount AS amount, jsonb_array_length(r.orders)>v.void_count AS counted
    FROM public.restaurant_order_receipts r
    CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v
    WHERE r.business_id=p_business_id AND r.recorded_by=(SELECT auth.uid())
      AND r.recorded_at >= public.restaurant_business_day_start(p_day)
      AND r.recorded_at < public.restaurant_business_day_start(p_day+1)
    UNION ALL
    SELECT p.method, p.amount, true FROM public.restaurant_customer_credit_payments p
    WHERE p.business_id=p_business_id AND p.recorded_by=(SELECT auth.uid())
      AND p.recorded_at >= public.restaurant_business_day_start(p_day)
      AND p.recorded_at < public.restaurant_business_day_start(p_day+1)
  )
  SELECT totals.*, c.counted_cash,c.counted_orange,c.expected_cash,c.expected_orange,c.sale_count
  FROM (
    SELECT count(*) FILTER (WHERE counted), coalesce(sum(amount) FILTER (WHERE method='cash'),0),
      coalesce(sum(amount) FILTER (WHERE method='orange_money'),0) FROM received
  ) AS totals(sales,cash,orange)
  LEFT JOIN public.restaurant_cashier_counts c
    ON c.business_id=p_business_id AND c.recorded_by=(SELECT auth.uid()) AND c.day=p_day;
$$;

REVOKE ALL ON FUNCTION public.record_restaurant_customer_credit(uuid,uuid,uuid[],numeric,text,text,date),
  public.pay_restaurant_customer_credit(uuid,uuid,numeric,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_restaurant_customer_credit(uuid,uuid,uuid[],numeric,text,text,date),
  public.pay_restaurant_customer_credit(uuid,uuid,numeric,text) TO authenticated;
CREATE TABLE public.restaurant_order_costs (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  lines jsonb NOT NULL,
  total_cost numeric,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.restaurant_order_costs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_costs FROM PUBLIC, anon, authenticated;
CREATE INDEX restaurant_order_costs_business_date_idx ON public.restaurant_order_costs(business_id,recorded_at);

CREATE FUNCTION public.invalidate_restaurant_product_cost()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.menu_item_id IS DISTINCT FROM OLD.menu_item_id OR NEW.unit IS DISTINCT FROM OLD.unit THEN
    NEW.average_unit_cost := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invalidate_restaurant_product_cost BEFORE UPDATE OF menu_item_id,unit ON public.restaurant_products
FOR EACH ROW EXECUTE FUNCTION public.invalidate_restaurant_product_cost();

CREATE FUNCTION public.invalidate_restaurant_menu_cost()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF (NEW.track_stock IS DISTINCT FROM OLD.track_stock)
    OR (NEW.track_stock AND coalesce(NEW.stock_qty,0) > coalesce(OLD.stock_qty,0)) THEN
    UPDATE public.restaurant_products SET average_unit_cost=NULL
    WHERE business_id=NEW.business_id AND menu_item_id=NEW.id AND average_unit_cost IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$;
-- Purchase receipts explicitly write the new weighted cost after updating stock.
CREATE TRIGGER invalidate_restaurant_menu_cost AFTER UPDATE OF track_stock,stock_qty ON public.menu_items
FOR EACH ROW EXECUTE FUNCTION public.invalidate_restaurant_menu_cost();

CREATE FUNCTION public.capture_restaurant_order_cost()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.business_id IS NULL OR NEW.status NOT IN ('concluido','entregue') THEN RETURN NEW; END IF;
  INSERT INTO public.restaurant_order_costs(order_id,business_id,lines,total_cost)
  SELECT NEW.id,NEW.business_id,
    coalesce(jsonb_agg(jsonb_build_object('name',item.value->>'name','menu_item_id',item.value->>'menu_item_id',
      'qty',line.qty,'revenue',line.price*line.qty,'cost',product.average_unit_cost*line.qty)), '[]'::jsonb),
    CASE WHEN count(*)>0 AND bool_and(product.average_unit_cost IS NOT NULL AND line.qty IS NOT NULL AND line.price IS NOT NULL)
      THEN sum(product.average_unit_cost*line.qty) END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.items)='array' THEN NEW.items ELSE '[]'::jsonb END) AS item(value)
  CROSS JOIN LATERAL (
    SELECT CASE WHEN item.value->>'qty' ~ '^[0-9]{1,9}([.][0-9]{1,4})?$' THEN (item.value->>'qty')::numeric END AS qty,
      CASE WHEN item.value->>'price' ~ '^[0-9]{1,12}([.][0-9]{1,4})?$' THEN (item.value->>'price')::numeric END AS price
  ) line
  LEFT JOIN public.restaurant_products product ON product.business_id=NEW.business_id
    AND product.menu_item_id::text=item.value->>'menu_item_id'
  ON CONFLICT (order_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER capture_restaurant_order_cost AFTER INSERT OR UPDATE OF status ON public.orders
FOR EACH ROW WHEN (NEW.status IN ('concluido','entregue')) EXECUTE FUNCTION public.capture_restaurant_order_cost();

CREATE FUNCTION public.get_restaurant_operations_finance(p_business_id uuid,p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_date IS NULL OR p_date>public.restaurant_business_day(now()) THEN
    RAISE EXCEPTION 'Data inválida' USING ERRCODE='22023';
  END IF;
  RETURN (
    WITH bounds AS (
      SELECT public.restaurant_business_day_start(p_date) AS start_at, public.restaurant_business_day_start(p_date+1) AS end_at,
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
        coalesce(sum(amount) FILTER (WHERE kind='personal'),0) AS personal
      FROM public.restaurant_expenses WHERE business_id=p_business_id AND spent_on=p_date
    ), purchases AS (
      SELECT coalesce(sum(total),0) AS total,coalesce(sum(consumable_total),0) AS consumables
      FROM public.restaurant_purchases WHERE business_id=p_business_id AND purchased_on=p_date
    ), fees AS (
      SELECT coalesce(sum(l.amount),0) AS total
      FROM public.ledger_entries l CROSS JOIN bounds b
      WHERE l.business_id=p_business_id AND l.entry_type='comissao_restaurante'
        AND l.created_at >= b.start_at AND l.created_at < b.end_at
    )
    SELECT jsonb_build_object('sales',sales.revenue,'sales_count',sales.order_count,
      'purchases',purchases.total,'consumables',purchases.consumables,'operating',expenses.operating,
      'personal',expenses.personal,'commissions',fees.total,'known_cost',costs.known_cost,
      'unresolved',greatest(sales.order_count-costs.complete_count,0),
      'result',CASE WHEN sales.order_count=costs.complete_count
        THEN sales.revenue-costs.known_cost-expenses.operating-purchases.consumables-fees.total END,
      'items',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.name,m.menu_item) FROM marginal m),'[]'::jsonb))
    FROM sales CROSS JOIN costs CROSS JOIN expenses CROSS JOIN purchases CROSS JOIN fees
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_operations_finance(uuid,date),
  public.invalidate_restaurant_product_cost(), public.invalidate_restaurant_menu_cost(),
  public.capture_restaurant_order_cost() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_operations_finance(uuid,date) TO authenticated;
