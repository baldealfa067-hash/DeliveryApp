CREATE FUNCTION public.get_restaurant_order_credit_snapshot(p_business_id uuid,p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'orders'),false) THEN
   RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('updated_at',o.updated_at,'total',o.total,'items',o.items) INTO snapshot
 FROM public.orders o WHERE o.id=p_order_id AND o.business_id=p_business_id AND o.source='manual'
 AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
 AND o.payment_status='pendente' AND o.payment_method IS DISTINCT FROM 'online'
 AND o.payment_proof_url IS NULL AND o.total>0
 AND (o.consumption_option='para_levar' OR (o.consumption_option='comer_no_local' AND o.table_number IS NOT NULL))
 AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders r WHERE r.order_id=o.id)
 AND NOT EXISTS (SELECT 1 FROM public.restaurant_customer_credit_orders c WHERE c.order_id=o.id);
 IF snapshot IS NULL THEN
   RAISE EXCEPTION 'O pedido não está disponível para registar a crédito.' USING ERRCODE='PT409';
 END IF;
 RETURN snapshot;
END;
$$;
REVOKE ALL ON FUNCTION public.get_restaurant_order_credit_snapshot(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_restaurant_order_credit_snapshot(uuid,uuid) TO authenticated;
