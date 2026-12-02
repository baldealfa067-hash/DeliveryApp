CREATE FUNCTION public.attach_new_fleet_driver(p_owner uuid, p_user uuid, p_phone text, p_name text, p_vehicle text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_fleet uuid;
  v_driver uuid;
BEGIN
  SELECT id INTO v_fleet FROM public.fleets WHERE owner_user_id = p_owner AND is_active FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Só o proprietário de uma frota ativa pode adicionar motoristas' USING ERRCODE = '42501'; END IF;
  IF p_phone !~ '^[1-9][0-9]{6,8}$' OR NOT EXISTS (
    SELECT 1 FROM auth.users WHERE id = p_user AND email = 'c' || p_phone || '@deliveryapp.gw'
      AND email_confirmed_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'Conta de motorista inválida'; END IF;
  INSERT INTO public.drivers(user_id, name, phone, vehicle_type, fleet_id, is_available)
  VALUES (p_user, p_name, p_phone, p_vehicle, v_fleet, false) RETURNING id INTO v_driver;
  INSERT INTO public.user_roles(user_id, role) VALUES (p_user, 'driver') ON CONFLICT DO NOTHING;
  RETURN v_driver;
END;
$$;
REVOKE ALL ON FUNCTION public.attach_new_fleet_driver(uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_new_fleet_driver(uuid,uuid,text,text,text) TO service_role;
