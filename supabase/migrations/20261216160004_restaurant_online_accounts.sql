-- Dedicated memberships: no owner role or restaurant_team permissions are granted.
CREATE TABLE public.restaurant_online_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX restaurant_online_accounts_business_idx ON public.restaurant_online_accounts(business_id);
ALTER TABLE public.restaurant_online_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_online_accounts FROM PUBLIC, anon, authenticated;

-- An existing restaurant owner must not upgrade these accounts via the team UI.
CREATE FUNCTION public.prevent_online_account_team_membership()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.restaurant_online_accounts WHERE user_id=NEW.user_id) THEN
    RAISE EXCEPTION 'Esta conta é reservada a pedidos online' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.prevent_online_account_team_membership() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER prevent_online_account_team_membership
BEFORE INSERT OR UPDATE OF user_id ON public.restaurant_team
FOR EACH ROW EXECUTE FUNCTION public.prevent_online_account_team_membership();

CREATE FUNCTION public.provision_restaurant_online_account(p_admin_id uuid, p_business_id uuid, p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.has_role(p_admin_id, 'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id=p_business_id AND profile_type='business'
  ) OR NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id=p_user_id AND email_confirmed_at IS NOT NULL
      AND raw_app_meta_data->>'itudoo_account'='orders_only'
  ) OR EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id=p_user_id AND role<>'client'
  ) OR EXISTS (
    SELECT 1 FROM public.restaurant_team WHERE user_id=p_user_id
  ) THEN
    RAISE EXCEPTION 'Conta ou restaurante inválido' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.restaurant_online_accounts(user_id,business_id) VALUES (p_user_id,p_business_id);
END $$;
REVOKE ALL ON FUNCTION public.provision_restaurant_online_account(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_restaurant_online_account(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.admin_list_restaurant_online_accounts()
RETURNS TABLE(user_id uuid, business_name text, email text, active boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT a.user_id, p.name::text, u.email::text, a.active
    FROM public.restaurant_online_accounts a
    JOIN public.profiles p ON p.id=a.business_id
    JOIN auth.users u ON u.id=a.user_id
    ORDER BY p.name,u.email;
END $$;

CREATE FUNCTION public.admin_set_restaurant_online_access(p_user_id uuid, p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  UPDATE public.restaurant_online_accounts SET active=p_active WHERE user_id=p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta não encontrada' USING ERRCODE='22023'; END IF;
END $$;

CREATE FUNCTION public.get_my_restaurant_online_account()
RETURNS TABLE(business_name text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.name::text, a.active FROM public.restaurant_online_accounts a
  JOIN public.profiles p ON p.id=a.business_id
  WHERE a.user_id=(SELECT auth.uid()) AND p.profile_type='business';
$$;

-- Return the operational subset only: no phone, address, delivery
-- codes, internal dashboard data or unrestricted order payload.
CREATE FUNCTION public.get_my_restaurant_online_orders(p_day date DEFAULT NULL, p_offset integer DEFAULT 0)
RETURNS TABLE(id uuid, order_number bigint, status text, consumption_option text, total numeric,
  payment_method text, payment_status text, created_at timestamptz, items jsonb, payment_proof_ref text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.id, o.order_number::bigint, o.status::text, o.consumption_option::text,
    o.total::numeric, o.payment_method::text, o.payment_status::text, o.created_at,
    coalesce((SELECT jsonb_agg(jsonb_build_object('name',i->>'name','qty',i->'qty') ORDER BY item_no)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.items::jsonb)='array'
        THEN o.items::jsonb ELSE '[]'::jsonb END) WITH ORDINALITY AS item(i,item_no)), '[]'::jsonb),
    CASE WHEN p_day IS NULL AND o.payment_method='online' AND o.payment_status='pendente' THEN o.payment_proof_url END
  FROM public.restaurant_online_accounts a
  JOIN public.profiles p ON p.id=a.business_id AND p.profile_type='business'
  JOIN public.orders o ON o.business_id=a.business_id AND o.source='app'
  WHERE a.user_id=(SELECT auth.uid()) AND a.active
    AND ((p_day IS NULL AND o.status NOT IN ('entregue','concluido','cancelado'))
      OR (p_day IS NOT NULL AND o.created_at >= (p_day::timestamp AT TIME ZONE 'Africa/Bissau')
        AND o.created_at < ((p_day+1)::timestamp AT TIME ZONE 'Africa/Bissau')))
  ORDER BY o.created_at DESC, o.id DESC OFFSET greatest(p_offset,0) LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.admin_list_restaurant_online_accounts(),
  public.admin_set_restaurant_online_access(uuid,boolean), public.get_my_restaurant_online_account(),
  public.get_my_restaurant_online_orders(date,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_restaurant_online_accounts(),
  public.admin_set_restaurant_online_access(uuid,boolean), public.get_my_restaurant_online_account(),
  public.get_my_restaurant_online_orders(date,integer) TO authenticated;

-- Reuse the existing transaction and logistics orchestration. Expand only this
-- permission check, not the generic restaurant_team checks or any table RLS.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.update_order_status(uuid,text,text,integer)'::regprocedure);
  modified text;
BEGIN
  modified := replace(definition,
    $old$ELSE public.has_restaurant_permission(v_business_id, 'orders') END;$old$,
    $new$ELSE public.has_restaurant_permission(v_business_id, 'orders') OR EXISTS (
      SELECT 1 FROM public.restaurant_online_accounts a
      JOIN public.profiles p ON p.id=a.business_id AND p.profile_type='business'
      JOIN public.orders o ON o.id=p_order_id AND o.business_id=a.business_id AND o.source='app'
      WHERE a.user_id=auth.uid() AND a.active
      AND (o.payment_method IS DISTINCT FROM 'online' OR o.payment_status='validado')
      AND ((v_current_status='novo' AND p_new_status='confirmado')
        OR (v_current_status='confirmado' AND p_new_status='em_preparacao')
        OR (v_current_status IN ('em_preparacao','na_cozinha') AND p_new_status='pronto')
        OR (v_current_status='pronto' AND p_new_status='concluido'
          AND v_consumption IN ('para_levar','comer_no_local')))
    ) END;$new$);
  IF modified=definition THEN RAISE EXCEPTION 'Order permission guard missing'; END IF;
  EXECUTE modified;
END
$migration$;

-- Proof objects remain private. Permit only an active account for the exact
-- restaurant and only while the app order's payment needs validation.
CREATE FUNCTION public.can_review_restaurant_online_proof(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.restaurant_online_accounts a
    JOIN public.profiles p ON p.id=a.business_id AND p.profile_type='business'
    JOIN public.orders o ON o.business_id=a.business_id AND o.source='app'
    WHERE a.user_id=(SELECT auth.uid()) AND a.active AND o.payment_proof_url=p_name
      AND o.payment_method='online' AND o.payment_status='pendente'
      AND o.status NOT IN ('cancelado','concluido','entregue')
  );
$$;
REVOKE ALL ON FUNCTION public.can_review_restaurant_online_proof(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_review_restaurant_online_proof(text) TO authenticated;
CREATE POLICY "Online account reads its pending order proof" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id='comprovativos' AND public.can_review_restaurant_online_proof(name));

CREATE FUNCTION public.review_restaurant_online_payment(p_order_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('validado','rejeitado') THEN
    RAISE EXCEPTION 'Estado inválido' USING ERRCODE='22023';
  END IF;
  UPDATE public.orders o SET payment_status=p_status
  WHERE o.id=p_order_id AND o.source='app' AND o.payment_method='online'
    AND o.payment_status='pendente' AND o.payment_proof_url IS NOT NULL
    AND o.status NOT IN ('cancelado','concluido','entregue')
    AND EXISTS (
      SELECT 1 FROM public.restaurant_online_accounts a
      JOIN public.profiles p ON p.id=a.business_id AND p.profile_type='business'
      WHERE a.user_id=auth.uid() AND a.active AND a.business_id=o.business_id
    );
  IF NOT FOUND THEN RAISE EXCEPTION 'Pagamento indisponível' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.review_restaurant_online_payment(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_restaurant_online_payment(uuid,text) TO authenticated;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.reoffer_delivery(uuid)'::regprocedure);
  modified text;
BEGIN
  modified := replace(definition,
    $old$WHERE o.id = p_order_id AND public.has_restaurant_permission(o.business_id, 'orders')$old$,
    $new$WHERE o.id = p_order_id AND (public.has_restaurant_permission(o.business_id, 'orders') OR (
      o.source='app' AND o.status='aguardando_motorista' AND EXISTS (
        SELECT 1 FROM public.restaurant_online_accounts a
        WHERE a.business_id=o.business_id AND a.user_id=auth.uid() AND a.active AND p.profile_type='business'
      )
    ))$new$);
  IF modified=definition THEN RAISE EXCEPTION 'Reoffer permission guard missing'; END IF;
  EXECUTE modified;
END
$migration$;
