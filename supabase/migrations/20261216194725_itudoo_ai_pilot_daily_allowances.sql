CREATE TABLE itudoo_ai_pilot_private.daily_allowances (
  business_id uuid NOT NULL REFERENCES itudoo_ai_pilot_private.owners(business_id) ON DELETE CASCADE,
  day date NOT NULL,
  call_limit integer NOT NULL CHECK (call_limit BETWEEN 9 AND 12),
  PRIMARY KEY (business_id,day)
);
ALTER TABLE itudoo_ai_pilot_private.daily_allowances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.daily_allowances FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE itudoo_ai_pilot_private.usage
  DROP CONSTRAINT usage_calls_check,
  ADD CONSTRAINT usage_calls_check CHECK (calls BETWEEN 1 AND 12);
CREATE OR REPLACE FUNCTION public.itudoo_ai_pilot_access(p_business_id uuid,p_actor_id uuid,p_reserve boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_day date;
  v_limit integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM itudoo_ai_pilot_private.owners a JOIN public.profiles p ON p.id=a.business_id
    WHERE a.business_id=p_business_id AND a.owner_id=p_actor_id
      AND p.user_id=a.owner_id AND a.enabled FOR SHARE OF a
  ) THEN RETURN false; END IF;
  IF p_reserve IS NOT TRUE THEN RETURN true; END IF;
  v_day := public.restaurant_business_day(now());
  SELECT COALESCE((
    SELECT x.call_limit FROM itudoo_ai_pilot_private.daily_allowances x
    WHERE x.business_id=p_business_id AND x.day=v_day
  ),8) INTO v_limit;
  INSERT INTO itudoo_ai_pilot_private.usage AS u(business_id,day,calls)
    VALUES(p_business_id,v_day,1)
    ON CONFLICT(business_id,day) DO UPDATE SET calls=u.calls+1 WHERE u.calls<v_limit;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.itudoo_ai_pilot_access(uuid,uuid,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_pilot_access(uuid,uuid,boolean) TO service_role;

