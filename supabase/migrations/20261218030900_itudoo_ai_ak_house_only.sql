-- The UUID is the verified business, not a display name, user claim or browser flag.
CREATE FUNCTION itudoo_ai_pilot_private.allowed_house(venue uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (
   SELECT 1 FROM itudoo_ai_pilot_private.owners o
   JOIN public.profiles p ON p.id=o.business_id AND p.user_id=o.owner_id
   WHERE o.business_id='68acd885-2cde-44c9-b174-2525a9091b7d' AND o.business_id=venue
     AND o.enabled AND o.owner_id=actor
 );
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.allowed_house FROM PUBLIC,anon,authenticated,service_role;

-- INVOKER reports call this guard too. The guard accepts no user id.
CREATE FUNCTION public.itudoo_ai_require_access(p_business_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT itudoo_ai_pilot_private.allowed_house(p_business_id,auth.uid()) THEN
  RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_require_access FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_require_access TO authenticated;

-- Preserve signatures, grants, security mode (including invoker RLS), volatility
-- and the original stock, payroll, budget and report validations. Abort on drift.
DO $guard$
DECLARE f record; body text; guard_sql text; revised text;
BEGIN
 FOR f IN SELECT p.oid,p.proname,p.proargnames[1] AS arg,l.lanname
   FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
   WHERE p.pronamespace='public'::regnamespace AND
    (left(p.proname,10)='itudoo_ai_' OR p.proname IN ('admin_itudoo_ai_provider_settings','admin_set_itudoo_ai_provider_settings'))
    AND p.proname<>'itudoo_ai_require_access'
 LOOP
  body:=pg_get_functiondef(f.oid);
  IF f.proname='itudoo_ai_resolve_whatsapp_link' THEN
   revised:=replace(body,'WHERE l.phone=p_phone','WHERE itudoo_ai_pilot_private.allowed_house(l.business_id,l.owner_id) AND l.phone=p_phone');
  ELSIF f.proname='itudoo_ai_verify_whatsapp_pairing' THEN
   revised:=replace(body,'WHERE p.id=c.business_id','WHERE itudoo_ai_pilot_private.allowed_house(c.business_id,c.owner_id) AND p.id=c.business_id');
  ELSIF f.proname IN ('itudoo_ai_whatsapp_reply_report','itudoo_ai_whatsapp_reserve_provider_request') THEN
   revised:=replace(body,'WHERE l.phone = p_phone','WHERE itudoo_ai_pilot_private.allowed_house(l.business_id,l.owner_id) AND l.phone = p_phone');
  ELSIF f.arg='p_business_id' AND f.lanname='plpgsql' THEN
   guard_sql:='PERFORM public.itudoo_ai_require_access(p_business_id);';
   IF f.proname='itudoo_ai_quota' THEN
    guard_sql:=$g$IF NOT itudoo_ai_pilot_private.allowed_house(p_business_id,auth.uid()) THEN
     RETURN jsonb_build_object('allowed',false,'provider_allowed',false,'reason','forbidden'); END IF;$g$;
   ELSIF f.proname='itudoo_ai_pilot_access' THEN
    guard_sql:='IF NOT itudoo_ai_pilot_private.allowed_house(p_business_id,p_actor_id) THEN RETURN false; END IF;';
   ELSIF f.proname IN ('itudoo_ai_reserve_provider_request','admin_itudoo_ai_provider_settings','admin_set_itudoo_ai_provider_settings') THEN
    -- Service-only reservation and platform-admin settings keep their own role checks.
    guard_sql:=$g$IF NOT EXISTS (SELECT 1 FROM public.profiles g WHERE g.id=p_business_id
      AND itudoo_ai_pilot_private.allowed_house(g.id,g.user_id)) THEN
     RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;$g$;
   END IF;
   revised:=regexp_replace(body,'(?in)^[[:blank:]]*BEGIN\M',E'BEGIN\n '||guard_sql||E'\n');
  ELSE RAISE EXCEPTION 'Unrecognised AI routine %',f.proname;
  END IF;
  IF revised IS NOT DISTINCT FROM body THEN RAISE EXCEPTION 'Guard missing for %',f.proname; END IF;
  EXECUTE revised;
 END LOOP;
END;
$guard$;

-- The old report narrator no longer needs a service credential.
CREATE FUNCTION public.itudoo_ai_reserve_explanation(p_business_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.itudoo_ai_require_access(p_business_id);
 IF NOT coalesce((public.itudoo_ai_quota(p_business_id,NULL)->>'provider_allowed')::boolean,false) THEN RETURN false; END IF;
 RETURN public.itudoo_ai_reserve_provider_request(p_business_id);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_reserve_explanation FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_reserve_explanation TO authenticated;
