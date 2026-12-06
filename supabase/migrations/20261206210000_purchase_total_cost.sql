CREATE OR REPLACE FUNCTION public.record_restaurant_purchase(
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

  FOR item IN SELECT * FROM jsonb_to_recordset(p_lines) AS l(product_id uuid,quantity numeric,unit_cost numeric, category text, line_total numeric)
    ORDER BY product_id
  LOOP
    IF NOT coalesce(item.quantity > 0 AND item.quantity <= 999999
      AND item.quantity=round(item.quantity,3)
      AND (
        (item.line_total IS NOT NULL
         AND item.line_total BETWEEN 0 AND 99999999
         AND item.line_total=round(item.line_total)
         AND item.line_total / NULLIF(item.quantity,0) <= 99999999)
        OR
        (item.line_total IS NULL
         AND item.unit_cost BETWEEN 0 AND 99999999
         AND item.unit_cost=round(item.unit_cost,2))
      ),false) THEN
      RAISE EXCEPTION 'Quantidade ou custo inválido.' USING ERRCODE='22023';
    END IF;
    IF item.category IS NOT NULL AND item.category NOT IN ('kitchen','bar','maintenance','utilities','other') THEN
      RAISE EXCEPTION 'Categoria inválida.' USING ERRCODE='22023';
    END IF;
    SELECT * INTO product FROM public.restaurant_products WHERE business_id=p_business_id AND id=item.product_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto inválido.' USING ERRCODE='22023'; END IF;

    IF item.line_total IS NOT NULL THEN
      item.unit_cost := item.line_total / item.quantity;
    ELSE
      item.line_total := round(item.quantity * item.unit_cost);
    END IF;

    amount := amount + item.line_total;
    IF product.kind='consumable' THEN consumables := consumables + item.line_total; END IF;
    snapshot := snapshot || jsonb_build_array(jsonb_build_object(
      'product_id',product.id,'name',product.name,'unit',product.unit,'kind',product.kind,
      'category',item.category,'quantity',item.quantity,'unit_cost',item.unit_cost,'subtotal',item.line_total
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
