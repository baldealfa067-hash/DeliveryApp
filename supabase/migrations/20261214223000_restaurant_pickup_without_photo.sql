-- Restaurant pickups can be attested by the assigned driver. Parcel pickups
-- retain the existing GPS/photo route; final delivery still requires its code.
ALTER TABLE public.delivery_proofs ADD COLUMN pickup_confirmed_at timestamptz
  CHECK (pickup_confirmed_at IS NULL OR (stage = 'pickup' AND photo_url IS NULL AND code_validated_at IS NULL));

CREATE FUNCTION public.confirm_restaurant_pickup(p_delivery_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_delivery public.deliveries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sessão.'; END IF;

  -- Keep the lock order used by validate_delivery_code: order, then delivery.
  SELECT o.* INTO v_order
  FROM public.orders o
  JOIN public.deliveries d ON d.order_id = o.id
  JOIN public.drivers dr ON dr.id = d.driver_id
  WHERE d.id = p_delivery_id AND dr.user_id = auth.uid()
    AND o.kind = 'restaurante' AND o.consumption_option = 'entrega'
  FOR UPDATE OF o;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recolha de restaurante não encontrada.'; END IF;

  SELECT d.* INTO v_delivery FROM public.deliveries d
  JOIN public.drivers dr ON dr.id = d.driver_id
  WHERE d.id = p_delivery_id AND d.order_id = v_order.id AND dr.user_id = auth.uid()
  FOR UPDATE OF d;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entrega não encontrada.'; END IF;

  -- A repeated tap after successful pickup is a no-op, including notifications.
  IF v_delivery.status IN ('recolhido', 'em_entrega', 'entregue')
    AND EXISTS (
      SELECT 1 FROM public.delivery_proofs p
      WHERE p.delivery_id = v_delivery.id AND p.order_id = v_order.id
        AND p.driver_id = v_delivery.driver_id AND p.stage = 'pickup'
        AND (p.pickup_confirmed_at IS NOT NULL OR
          (p.gps_verified_at IS NOT NULL AND p.photo_url IS NOT NULL))
    ) THEN RETURN; END IF;

  IF v_delivery.status <> 'aceite' OR v_order.status <> 'motorista_encontrado' THEN
    RAISE EXCEPTION 'Esta recolha já não está disponível.';
  END IF;

  INSERT INTO public.delivery_proofs (delivery_id, order_id, driver_id, stage, pickup_confirmed_at)
  VALUES (v_delivery.id, v_order.id, v_delivery.driver_id, 'pickup', now());
  PERFORM public.pickup_delivery(v_delivery.id);
END;
$$;

-- Keep the legacy list RPC and its return type intact for older clients.
CREATE FUNCTION public.get_my_deliveries_with_pickup_policy()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT to_jsonb(d) || jsonb_build_object('restaurant_pickup',
    o.kind = 'restaurante' AND o.consumption_option = 'entrega')
  FROM public.get_my_deliveries() d
  JOIN public.orders o ON o.id = d.order_id
  ORDER BY d.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.tg_exige_prova_de_entrega()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_stage text;
BEGIN
  IF NEW.consumption_option <> 'entrega' OR OLD.status = NEW.status
    OR auth.uid() IS NULL OR public.has_role(auth.uid(), 'admin') THEN
    RETURN NEW;
  END IF;

  v_stage := CASE
    WHEN NEW.status = 'concluido' THEN 'delivery'
    WHEN NEW.status IN ('pedido_recolhido', 'a_caminho') THEN 'pickup'
  END;
  IF v_stage IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.delivery_proofs p
    JOIN public.deliveries d ON d.id = p.delivery_id AND d.driver_id = p.driver_id
    WHERE p.order_id = NEW.id AND d.order_id = NEW.id AND p.stage = v_stage
      AND ((v_stage = 'delivery' AND p.code_validated_at IS NOT NULL)
        OR (v_stage = 'pickup' AND (
          (p.gps_verified_at IS NOT NULL AND p.photo_url IS NOT NULL)
          OR (NEW.kind = 'restaurante' AND p.pickup_confirmed_at IS NOT NULL))))
  ) THEN
    RAISE EXCEPTION 'Confirma esta etapa no painel do motorista.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_order_photo_proof(p_order_id uuid, p_stage text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('existe', true, 'tipo',
    CASE WHEN pr.code_validated_at IS NOT NULL THEN 'codigo'
         WHEN pr.pickup_confirmed_at IS NOT NULL THEN 'recolha'
         ELSE 'foto' END,
    'foto', pr.photo_url, 'registada_em',
    coalesce(pr.code_validated_at, pr.pickup_confirmed_at, pr.gps_verified_at, pr.created_at))
  FROM public.orders o
  JOIN public.delivery_proofs pr ON pr.order_id = o.id
  WHERE o.id = p_order_id AND pr.stage = p_stage
    AND (pr.photo_url IS NOT NULL OR pr.code_validated_at IS NOT NULL OR pr.pickup_confirmed_at IS NOT NULL)
    AND (p_stage = 'pickup' AND o.customer_id = auth.uid()
      OR p_stage = 'delivery' AND (public.is_business_owner(o.business_id) OR o.customer_id = auth.uid())
      OR public.has_role(auth.uid(), 'admin'))
  ORDER BY (pr.code_validated_at IS NOT NULL) DESC, pr.created_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.confirm_restaurant_pickup(uuid),
  public.get_my_deliveries_with_pickup_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_restaurant_pickup(uuid),
  public.get_my_deliveries_with_pickup_policy() TO authenticated;
