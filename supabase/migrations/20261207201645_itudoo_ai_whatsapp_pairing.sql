CREATE TABLE public.itudoo_ai_whatsapp_pairings (
  business_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  code_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  verified_phone text CHECK (verified_phone ~ '^[1-9][0-9]{6,14}$')
);

CREATE TABLE public.itudoo_ai_whatsapp_links (
  business_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  phone text NOT NULL UNIQUE CHECK (phone ~ '^[1-9][0-9]{6,14}$'),
  confirmed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.itudoo_ai_whatsapp_events (
  message_id text PRIMARY KEY CHECK (char_length(message_id) BETWEEN 1 AND 256),
  received_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.itudoo_ai_whatsapp_pairings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itudoo_ai_whatsapp_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itudoo_ai_whatsapp_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.itudoo_ai_whatsapp_pairings,public.itudoo_ai_whatsapp_links,public.itudoo_ai_whatsapp_events
  FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.itudoo_ai_start_whatsapp_pairing(p_business_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE code text;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  code := encode(extensions.gen_random_bytes(16),'hex');
  INSERT INTO public.itudoo_ai_whatsapp_pairings(business_id,owner_id,code_hash,expires_at)
  VALUES (p_business_id,auth.uid(),sha256(convert_to(code,'UTF8')),now()+interval '10 minutes')
  ON CONFLICT(business_id) DO UPDATE SET owner_id=excluded.owner_id,code_hash=excluded.code_hash,
    expires_at=excluded.expires_at,verified_phone=NULL;
  RETURN code;
END;
$$;

CREATE FUNCTION public.itudoo_ai_whatsapp_status(p_business_id uuid)
RETURNS TABLE(linked_phone text,pending_phone text,expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT l.phone,c.verified_phone,c.expires_at
  FROM public.profiles p
  LEFT JOIN public.itudoo_ai_whatsapp_links l ON l.business_id=p.id AND l.owner_id=auth.uid()
  LEFT JOIN public.itudoo_ai_whatsapp_pairings c ON c.business_id=p.id AND c.owner_id=auth.uid() AND c.expires_at>now()
  WHERE p.id=p_business_id;
END;
$$;

-- The webhook must verify Meta's signature and phone-number ID before calling this function.
CREATE FUNCTION public.itudoo_ai_verify_whatsapp_pairing(p_message_id text,p_phone text,p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_message_id IS NULL OR char_length(p_message_id) NOT BETWEEN 1 AND 256
    OR p_phone IS NULL OR p_phone !~ '^[1-9][0-9]{6,14}$'
    OR p_code IS NULL OR p_code !~ '^[0-9a-f]{32}$' THEN RETURN false; END IF;
  INSERT INTO public.itudoo_ai_whatsapp_events(message_id) VALUES(p_message_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.itudoo_ai_whatsapp_pairings c SET verified_phone=p_phone
  FROM public.profiles p
  WHERE p.id=c.business_id AND p.user_id=c.owner_id
    AND c.code_hash=sha256(convert_to(p_code,'UTF8'))
    AND c.expires_at>now() AND c.verified_phone IS NULL;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.itudoo_ai_confirm_whatsapp_pairing(p_business_id uuid,p_expected_phone text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE challenge public.itudoo_ai_whatsapp_pairings%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  SELECT * INTO challenge FROM public.itudoo_ai_whatsapp_pairings
  WHERE business_id=p_business_id AND owner_id=auth.uid() FOR UPDATE;
  IF NOT FOUND OR challenge.expires_at<=now() OR challenge.verified_phone IS NULL
    OR challenge.verified_phone IS DISTINCT FROM p_expected_phone THEN
    RAISE EXCEPTION 'Ligação pendente inválida' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.itudoo_ai_whatsapp_links(business_id,owner_id,phone)
  VALUES (p_business_id,auth.uid(),challenge.verified_phone)
  ON CONFLICT(business_id) DO UPDATE SET owner_id=excluded.owner_id,phone=excluded.phone,confirmed_at=now();
  DELETE FROM public.itudoo_ai_whatsapp_pairings WHERE business_id=p_business_id;
END;
$$;

CREATE FUNCTION public.itudoo_ai_revoke_whatsapp_link(p_business_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  DELETE FROM public.itudoo_ai_whatsapp_pairings WHERE business_id=p_business_id;
  DELETE FROM public.itudoo_ai_whatsapp_links WHERE business_id=p_business_id;
END;
$$;

CREATE FUNCTION public.itudoo_ai_resolve_whatsapp_link(p_phone text)
RETURNS TABLE(business_id uuid,owner_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT l.business_id,l.owner_id
  FROM public.itudoo_ai_whatsapp_links l JOIN public.profiles p ON p.id=l.business_id AND p.user_id=l.owner_id
  WHERE l.phone=p_phone AND p.profile_type='business'
$$;

REVOKE ALL ON FUNCTION public.itudoo_ai_start_whatsapp_pairing(uuid),public.itudoo_ai_whatsapp_status(uuid),
  public.itudoo_ai_verify_whatsapp_pairing(text,text,text),public.itudoo_ai_confirm_whatsapp_pairing(uuid,text),
  public.itudoo_ai_revoke_whatsapp_link(uuid),public.itudoo_ai_resolve_whatsapp_link(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_start_whatsapp_pairing(uuid),public.itudoo_ai_whatsapp_status(uuid),
  public.itudoo_ai_confirm_whatsapp_pairing(uuid,text),public.itudoo_ai_revoke_whatsapp_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_verify_whatsapp_pairing(text,text,text),public.itudoo_ai_resolve_whatsapp_link(text) TO service_role;
