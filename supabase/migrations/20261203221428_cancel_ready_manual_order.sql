CREATE FUNCTION public.cancel_ready_manual_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target public.orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(public.is_business_owner(target.business_id)
    OR public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  IF target.source IS DISTINCT FROM 'manual' OR target.status IS DISTINCT FROM 'pronto'
    OR target.consumption_option NOT IN ('comer_no_local','para_levar')
    OR target.payment_status IS DISTINCT FROM 'pendente' OR target.payment_proof_url IS NOT NULL
    OR target.payment_method = 'online'
    OR EXISTS (SELECT 1 FROM public.restaurant_receipt_orders WHERE order_id = target.id) THEN
    RAISE EXCEPTION 'Só podes anular aqui pedidos manuais prontos e por pagar.';
  END IF;

  PERFORM public.update_order_status(target.id,'cancelado','Pedido anulado pelo administrador',NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_ready_manual_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_ready_manual_order(uuid) TO authenticated;
