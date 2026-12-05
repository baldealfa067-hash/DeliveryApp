-- Close dine-in and takeaway offers without registering cash or creating a receipt.
CREATE FUNCTION public.close_full_restaurant_offer(p_order_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH closed AS (
    UPDATE public.orders o SET status='concluido', updated_at=now()
    WHERE o.id=p_order_id AND o.source='manual'
      AND o.consumption_option IN ('comer_no_local','para_levar')
      AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
      AND o.total=0 AND o.payment_status='pendente'
      AND o.payment_method IS DISTINCT FROM 'online' AND o.payment_proof_url IS NULL
      AND CASE WHEN jsonb_typeof(o.items)='array' THEN jsonb_array_length(o.items)>0
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(o.items) AS item(value)
          WHERE NOT (item.value @> '{"complimentary":true}'::jsonb))
        ELSE false END
    RETURNING o.id
  )
  INSERT INTO public.order_status_history(order_id,status,note,created_by)
  SELECT id,'concluido','Oferta integral concluída sem pagamento',auth.uid() FROM closed;
$$;
REVOKE ALL ON FUNCTION public.close_full_restaurant_offer(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.close_full_restaurant_offer_after_edit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM public.close_full_restaurant_offer(NEW.id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.close_full_restaurant_offer_after_edit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER close_full_restaurant_offer_after_edit
AFTER UPDATE OF items,total ON public.orders
FOR EACH ROW WHEN (NEW.source='manual' AND NEW.total=0)
EXECUTE FUNCTION public.close_full_restaurant_offer_after_edit();

-- Run after the manual order has been assigned to its account and its offer history saved.
DO $$
DECLARE
  definition text := pg_get_functiondef(
    'public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer,uuid)'::regprocedure
  );
BEGIN
  IF strpos(definition, '  RETURN v_order_id;') = 0 THEN
    RAISE EXCEPTION 'Não foi possível localizar a conclusão do pedido manual.';
  END IF;
  EXECUTE replace(definition, '  RETURN v_order_id;',
    '  PERFORM public.close_full_restaurant_offer(v_order_id);' || chr(10) || '  RETURN v_order_id;');
END;
$$;

-- Existing pending offers are eligible under the same rules.
SELECT public.close_full_restaurant_offer(o.id) FROM public.orders o
WHERE o.source='manual' AND o.total=0 AND o.payment_status='pendente'
  AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto');
