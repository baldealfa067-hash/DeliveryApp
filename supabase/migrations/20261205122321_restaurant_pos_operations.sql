DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.ledger_registar_conclusao(uuid)'::regprocedure);
  condition text := 'IF v_total > 0 AND v_source <> ''manual'' THEN';
BEGIN
  IF strpos(definition, condition) = 0 THEN
    RAISE EXCEPTION 'A condição de comissão esperada não foi encontrada';
  END IF;
  definition := replace(definition, '-- FASE 2.4: pedido manual nao gera comissao (decisao 5).', '-- Aplica a mesma comissão aos pedidos manuais e online.');
  EXECUTE replace(definition, condition, 'IF v_total > 0 THEN');
END
$migration$;

CREATE FUNCTION public.check_restaurant_platform_commission()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.key = 'commission_rate' AND NOT coalesce(
      CASE WHEN btrim(NEW.value) ~ '^[0-9]{1,3}([.][0-9]{1,6})?$'
        THEN btrim(NEW.value)::numeric BETWEEN 0 AND 100 END, false) THEN
    RAISE EXCEPTION 'A comissão deve estar entre 0 e 100 por cento.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER check_restaurant_platform_commission
BEFORE INSERT OR UPDATE OF key, value ON public.platform_settings
FOR EACH ROW EXECUTE FUNCTION public.check_restaurant_platform_commission();

DROP FUNCTION public.list_restaurant_team(uuid);

CREATE FUNCTION public.list_restaurant_team(p_business_id uuid)
RETURNS TABLE(user_id uuid, email text, permissions text[], display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT r.user_id, u.email::text, r.permissions, nullif(btrim(u.raw_user_meta_data->>'full_name'), '')
  FROM public.restaurant_team r JOIN auth.users u ON u.id = r.user_id
  WHERE r.business_id = p_business_id AND public.is_business_owner(p_business_id)
  ORDER BY coalesce(nullif(u.raw_user_meta_data->>'full_name', ''), u.email), r.user_id;
$$;

CREATE FUNCTION public.update_restaurant_team_member(p_business_id uuid, p_email text, p_permissions text[], p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  member_id uuid;
BEGIN
  IF NOT coalesce(public.is_business_owner(p_business_id), false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  SELECT r.user_id INTO member_id FROM public.restaurant_team r JOIN auth.users u ON u.id = r.user_id
  WHERE r.business_id = p_business_id AND lower(u.email) = lower(btrim(p_email))
  FOR UPDATE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Funcionário não pertence a este restaurante.'; END IF;
  IF cardinality(p_permissions) > 0 AND NOT coalesce(length(btrim(p_name)) BETWEEN 1 AND 100, false) THEN
    RAISE EXCEPTION 'Nome inválido.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.set_restaurant_team_access(p_business_id, p_email, p_permissions);
  IF cardinality(p_permissions) > 0 THEN
    UPDATE auth.users SET raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
      || jsonb_build_object('full_name', btrim(p_name)) WHERE id = member_id;
  END IF;
END;
$$;

CREATE TABLE public.restaurant_online_payment_operator (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  recorded_by uuid NOT NULL
);
ALTER TABLE public.restaurant_online_payment_operator ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_online_payment_operator FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.capture_restaurant_online_payment_operator()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.source = 'app' AND NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
    IF NEW.payment_status = 'validado' AND auth.uid() IS NOT NULL
      AND public.has_restaurant_permission(NEW.business_id, 'orders') THEN
      INSERT INTO public.restaurant_online_payment_operator (order_id, recorded_by)
      VALUES (NEW.id, auth.uid())
      ON CONFLICT (order_id) DO UPDATE SET recorded_by = excluded.recorded_by;
    ELSE
      DELETE FROM public.restaurant_online_payment_operator WHERE order_id = NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER capture_restaurant_online_payment_operator
AFTER UPDATE OF payment_status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.capture_restaurant_online_payment_operator();

CREATE FUNCTION public.get_restaurant_pos_sales(p_business_id uuid, p_from date, p_until date, p_all boolean DEFAULT false)
RETURNS TABLE(sold_on date, employee_id uuid, employee_name text, origin text, amount numeric, order_count bigint, order_numbers text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_restaurant_permission(p_business_id,
      CASE WHEN p_all THEN 'finance' ELSE 'orders' END) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_until IS NULL OR NOT (p_until - p_from BETWEEN 1 AND 31) THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH bounds AS (
    SELECT greatest(public.restaurant_business_day_start(p_from),
      coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id), '-infinity'::timestamptz)) AS starts_at,
      public.restaurant_business_day_start(p_until) AS ends_at
  ), sales AS (
    SELECT r.recorded_at AS sold_at, r.recorded_by AS actor, r.cashier_name AS name,
      'manual'::text AS channel, greatest(r.total - v.void_amount, 0) AS net,
      greatest(jsonb_array_length(r.orders) - v.void_count, 0) AS qty, NULL::text AS ref
    FROM public.restaurant_order_receipts r CROSS JOIN bounds b
    CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v
    WHERE r.business_id=p_business_id AND r.recorded_at >= b.starts_at AND r.recorded_at < b.ends_at
      AND (p_all OR r.recorded_by=auth.uid())
    UNION ALL
    SELECT coalesce(completed.created_at, o.updated_at, o.created_at), attributed.actor, NULL::text,
      CASE WHEN o.source='manual' THEN 'manual' ELSE 'online' END,
      o.total, 1::bigint, o.order_number::text
    FROM public.orders o CROSS JOIN bounds b
    LEFT JOIN public.restaurant_online_payment_operator online_payment ON online_payment.order_id=o.id
    LEFT JOIN LATERAL (
      SELECT h.created_at, h.created_by FROM public.order_status_history h
      WHERE h.order_id=o.id AND h.status IN ('entregue','concluido')
      ORDER BY h.created_at LIMIT 1
    ) completed ON true
    LEFT JOIN public.restaurant_team team ON team.business_id=o.business_id AND team.user_id=completed.created_by
    LEFT JOIN public.profiles owner ON owner.id=o.business_id AND owner.user_id=completed.created_by
    CROSS JOIN LATERAL (
      SELECT coalesce(online_payment.recorded_by, team.user_id, owner.user_id) AS actor
    ) attributed
    WHERE o.business_id=p_business_id AND o.status IN ('concluido','entregue')
      AND coalesce(completed.created_at, o.updated_at, o.created_at) >= b.starts_at
      AND coalesce(completed.created_at, o.updated_at, o.created_at) < b.ends_at
      AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders m WHERE m.order_id=o.id)
      AND (p_all OR attributed.actor=auth.uid())
  )
  SELECT public.restaurant_business_day(s.sold_at), s.actor,
      coalesce(nullif(u.raw_user_meta_data->>'full_name',''), max(s.name),
        nullif(u.phone,''), regexp_replace(u.email::text, '^r([0-9]+)@deliveryapp[.]gw$', '\1')),
      s.channel, sum(s.net), sum(s.qty)::bigint,
      coalesce(array_agg(s.ref ORDER BY s.sold_at) FILTER (WHERE s.ref IS NOT NULL), ARRAY[]::text[])
  FROM sales s LEFT JOIN auth.users u ON u.id=s.actor
  WHERE s.qty > 0
  GROUP BY 1,s.actor,u.id,s.channel
  ORDER BY 1 DESC, 3 NULLS LAST, s.channel;
END;
$$;

REVOKE ALL ON FUNCTION public.list_restaurant_team(uuid),
  public.update_restaurant_team_member(uuid,text,text[],text),
  public.get_restaurant_pos_sales(uuid,date,date,boolean),
  public.check_restaurant_platform_commission(),
  public.capture_restaurant_online_payment_operator() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_restaurant_team(uuid),
  public.update_restaurant_team_member(uuid,text,text[],text),
  public.get_restaurant_pos_sales(uuid,date,date,boolean) TO authenticated;
