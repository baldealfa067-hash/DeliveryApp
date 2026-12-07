CREATE TABLE public.itudoo_ai_provider_settings (
  business_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  daily_request_limit integer NOT NULL DEFAULT 20 CHECK (daily_request_limit BETWEEN 1 AND 1000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.itudoo_ai_daily_usage (
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day date NOT NULL,
  requests integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
  PRIMARY KEY (business_id,day)
);
ALTER TABLE public.itudoo_ai_provider_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itudoo_ai_daily_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.itudoo_ai_provider_settings,public.itudoo_ai_daily_usage FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.admin_itudoo_ai_provider_settings(p_business_id uuid)
RETURNS TABLE(enabled boolean,daily_request_limit integer,requests_today integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT coalesce(s.enabled,false),coalesce(s.daily_request_limit,20),coalesce(u.requests,0)
  FROM public.profiles p LEFT JOIN public.itudoo_ai_provider_settings s ON s.business_id=p.id
    LEFT JOIN public.itudoo_ai_daily_usage u ON u.business_id=p.id AND u.day=public.restaurant_business_day(now())
  WHERE p.id=p_business_id AND p.profile_type='business';
END;
$$;

CREATE FUNCTION public.admin_set_itudoo_ai_provider_settings(p_business_id uuid,p_enabled boolean,p_daily_limit integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_enabled IS NULL OR NOT coalesce(p_daily_limit BETWEEN 1 AND 1000,false)
    OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_business_id AND profile_type='business') THEN
    RAISE EXCEPTION 'Configuração inválida' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.itudoo_ai_provider_settings(business_id,enabled,daily_request_limit)
  VALUES (p_business_id,p_enabled,p_daily_limit)
  ON CONFLICT(business_id) DO UPDATE SET enabled=excluded.enabled,
    daily_request_limit=excluded.daily_request_limit,updated_at=now();
END;
$$;

-- Only a trusted backend may reserve a request, after authorizing the
-- restaurant under the caller's identity. The default is disabled.
CREATE FUNCTION public.itudoo_ai_reserve_provider_request(p_business_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE max_requests integer;
BEGIN
  SELECT s.daily_request_limit INTO max_requests FROM public.itudoo_ai_provider_settings s
    WHERE s.business_id=p_business_id AND s.enabled FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.itudoo_ai_daily_usage AS u(business_id,day,requests)
  VALUES (p_business_id,public.restaurant_business_day(now()),1)
  ON CONFLICT(business_id,day) DO UPDATE SET requests=u.requests+1 WHERE u.requests<max_requests;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_itudoo_ai_provider_settings(uuid),
  public.admin_set_itudoo_ai_provider_settings(uuid,boolean,integer),
  public.itudoo_ai_reserve_provider_request(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_itudoo_ai_provider_settings(uuid),
  public.admin_set_itudoo_ai_provider_settings(uuid,boolean,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_reserve_provider_request(uuid) TO service_role;
