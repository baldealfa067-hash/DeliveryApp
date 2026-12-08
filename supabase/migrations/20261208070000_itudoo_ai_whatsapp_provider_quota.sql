CREATE FUNCTION public.itudoo_ai_whatsapp_reserve_provider_request(p_phone text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE venue uuid;
BEGIN
  SELECT l.business_id INTO venue
  FROM public.itudoo_ai_whatsapp_links l
  JOIN public.profiles p ON p.id = l.business_id AND p.user_id = l.owner_id
  WHERE l.phone = p_phone FOR SHARE OF l, p;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.itudoo_ai_reserve_provider_request(venue);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_whatsapp_reserve_provider_request(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_whatsapp_reserve_provider_request(text) TO service_role;
