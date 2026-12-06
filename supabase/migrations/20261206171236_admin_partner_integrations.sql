ALTER TABLE public.order_sync_connections
  ADD COLUMN label text CHECK (label IS NULL OR char_length(btrim(label)) BETWEEN 1 AND 100),
  ADD COLUMN can_update_orders boolean NOT NULL DEFAULT true;

CREATE FUNCTION public.admin_list_order_integrations()
RETURNS TABLE(id uuid, business_id uuid, business_name text, label text, start_at timestamptz,
  active boolean, can_update_orders boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT c.id,c.business_id,p.name,c.label,c.start_at,c.active,c.can_update_orders
  FROM public.order_sync_connections c JOIN public.profiles p ON p.id=c.business_id
  ORDER BY c.start_at DESC,c.id;
END;
$$;

CREATE FUNCTION public.admin_create_order_integration(p_business_id uuid,p_label text,p_can_update_orders boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE secret text;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF NOT coalesce(char_length(btrim(p_label)) BETWEEN 1 AND 100,false) OR p_can_update_orders IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=p_business_id AND p.profile_type='business') THEN
    RAISE EXCEPTION 'Integração inválida' USING ERRCODE='22023';
  END IF;
  secret := encode(extensions.gen_random_bytes(32),'hex');
  INSERT INTO public.order_sync_connections(business_id,token_hash,label,can_update_orders)
  VALUES (p_business_id,sha256(convert_to(secret,'UTF8')),btrim(p_label),p_can_update_orders);
  RETURN secret;
END;
$$;

CREATE FUNCTION public.admin_update_order_integration(p_id uuid,p_active boolean DEFAULT NULL,p_can_update_orders boolean DEFAULT NULL,p_rotate boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE secret text;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_rotate IS NULL OR (p_active IS NULL AND p_can_update_orders IS NULL AND NOT p_rotate) THEN
    RAISE EXCEPTION 'Integração inválida' USING ERRCODE='22023';
  END IF;
  IF p_rotate THEN
    secret := encode(extensions.gen_random_bytes(32),'hex');
  END IF;
  UPDATE public.order_sync_connections
  SET active=coalesce(p_active,active),can_update_orders=coalesce(p_can_update_orders,can_update_orders),
    token_hash=CASE WHEN p_rotate THEN sha256(convert_to(secret,'UTF8')) ELSE token_hash END
  WHERE id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Integração inválida' USING ERRCODE='22023'; END IF;
  RETURN secret;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_order_integrations(),
  public.admin_create_order_integration(uuid,text,boolean),
  public.admin_update_order_integration(uuid,boolean,boolean,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_order_integrations(),
  public.admin_create_order_integration(uuid,text,boolean),
  public.admin_update_order_integration(uuid,boolean,boolean,boolean) TO authenticated;

DO $$
DECLARE definition text; updated text;
BEGIN
  definition := pg_get_functiondef('public.apply_partner_order_action(text,uuid,text)'::regprocedure);
  updated := replace(definition,'AND c.active AND o.id = p_order_id','AND c.active AND c.can_update_orders AND o.id = p_order_id');
  IF updated=definition THEN RAISE EXCEPTION 'Partner order write filter not found'; END IF;
  EXECUTE updated;
END;
$$;
