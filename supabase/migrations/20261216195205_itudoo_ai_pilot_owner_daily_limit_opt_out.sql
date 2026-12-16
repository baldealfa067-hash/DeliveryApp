ALTER TABLE itudoo_ai_pilot_private.owners ADD COLUMN daily_limit_disabled boolean NOT NULL DEFAULT false;
ALTER TABLE itudoo_ai_pilot_private.usage
  DROP CONSTRAINT usage_calls_check,
  ADD CONSTRAINT usage_calls_check CHECK (calls>=1);
CREATE OR REPLACE FUNCTION public.itudoo_ai_pilot_access(p_business_id uuid,p_actor_id uuid,p_reserve boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_day date;
  v_limit integer;
  v_unlimited boolean;
BEGIN
  SELECT a.daily_limit_disabled INTO v_unlimited
    FROM itudoo_ai_pilot_private.owners a JOIN public.profiles p ON p.id=a.business_id
   WHERE a.business_id=p_business_id AND a.owner_id=p_actor_id
     AND p.user_id=a.owner_id AND a.enabled FOR SHARE OF a;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_reserve IS NOT TRUE THEN RETURN true; END IF;
  v_day := public.restaurant_business_day(now());
  SELECT COALESCE((
    SELECT x.call_limit FROM itudoo_ai_pilot_private.daily_allowances x
    WHERE x.business_id=p_business_id AND x.day=v_day
  ),8) INTO v_limit;
  INSERT INTO itudoo_ai_pilot_private.usage AS u(business_id,day,calls)
    VALUES(p_business_id,v_day,1)
    ON CONFLICT(business_id,day) DO UPDATE SET calls=u.calls+1 WHERE v_unlimited OR u.calls<v_limit;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.itudoo_ai_pilot_access(uuid,uuid,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_pilot_access(uuid,uuid,boolean) TO service_role;

