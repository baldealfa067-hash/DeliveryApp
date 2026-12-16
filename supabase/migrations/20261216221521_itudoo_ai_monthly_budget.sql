CREATE TABLE itudoo_ai_pilot_private.monthly_policy (
 business_id uuid PRIMARY KEY REFERENCES itudoo_ai_pilot_private.owners(business_id) ON DELETE CASCADE,
 provider_paused boolean NOT NULL DEFAULT false,
 owner_paused boolean NOT NULL DEFAULT false,
 budget_micros bigint CHECK (budget_micros BETWEEN 1 AND 1000000000000),
 warning_percent smallint NOT NULL DEFAULT 80 CHECK (warning_percent BETWEEN 1 AND 99),
 agent_micros bigint, explain_summary_micros bigint, preview_micros bigint, transcribe_micros bigint, realtime_micros bigint,
 CHECK (budget_micros IS NULL OR (
   agent_micros IS NOT NULL AND agent_micros BETWEEN 1 AND budget_micros
   AND explain_summary_micros IS NOT NULL AND explain_summary_micros BETWEEN 1 AND budget_micros
   AND preview_micros IS NOT NULL AND preview_micros BETWEEN 1 AND budget_micros
   AND transcribe_micros IS NOT NULL AND transcribe_micros BETWEEN 1 AND budget_micros
   AND realtime_micros IS NOT NULL AND realtime_micros BETWEEN 1 AND budget_micros))
);
CREATE TABLE itudoo_ai_pilot_private.monthly_reservations (
 business_id uuid NOT NULL REFERENCES itudoo_ai_pilot_private.owners(business_id) ON DELETE CASCADE,
 month date NOT NULL CHECK (extract(day FROM month)=1),
 reserved_micros bigint NOT NULL CHECK (reserved_micros>=0), PRIMARY KEY (business_id,month)
);
ALTER TABLE itudoo_ai_pilot_private.monthly_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE itudoo_ai_pilot_private.monthly_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE itudoo_ai_pilot_private.monthly_policy,itudoo_ai_pilot_private.monthly_reservations FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.itudoo_ai_quota(p_business_id uuid,p_operation text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
 v_actor uuid := (SELECT auth.uid()); v_unlimited boolean; v_phase1 boolean;
 v_day date := public.restaurant_business_day(now());
 v_month date := date_trunc('month',v_day::timestamp)::date;
 v_daily_limit integer; v_policy itudoo_ai_pilot_private.monthly_policy%ROWTYPE;
 v_reserved bigint := 0; v_cost bigint; v_reason text := NULL;
BEGIN
 SELECT a.daily_limit_disabled,a.phase1_enabled INTO v_unlimited,v_phase1 FROM itudoo_ai_pilot_private.owners a JOIN public.profiles p ON p.id=a.business_id
 WHERE a.business_id=p_business_id AND a.owner_id=v_actor AND p.user_id=v_actor AND a.enabled FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN jsonb_build_object('allowed',false,'provider_allowed',false,'reason','forbidden'); END IF;
 IF p_operation IS NOT NULL AND p_operation NOT IN ('agent','explain_summary','preview','transcribe','realtime')
 THEN RETURN jsonb_build_object('allowed',false,'provider_allowed',false,'reason','invalid_operation'); END IF;
 SELECT * INTO v_policy FROM itudoo_ai_pilot_private.monthly_policy x WHERE x.business_id=p_business_id FOR SHARE;
 SELECT coalesce((SELECT x.reserved_micros FROM itudoo_ai_pilot_private.monthly_reservations x WHERE x.business_id=p_business_id AND x.month=v_month),0) INTO v_reserved;
 IF coalesce(v_policy.provider_paused OR v_policy.owner_paused,false) THEN v_reason := 'paused';
 ELSIF v_policy.budget_micros IS NOT NULL THEN
  v_cost:=CASE p_operation WHEN 'agent' THEN v_policy.agent_micros WHEN 'explain_summary' THEN v_policy.explain_summary_micros
   WHEN 'preview' THEN v_policy.preview_micros WHEN 'transcribe' THEN v_policy.transcribe_micros WHEN 'realtime' THEN v_policy.realtime_micros ELSE NULL END;
  IF v_reserved>=v_policy.budget_micros OR coalesce(v_cost,0)>v_policy.budget_micros-v_reserved THEN v_reason:='monthly_budget'; END IF;
 END IF;
 IF p_operation IS NOT NULL AND v_reason IS NULL THEN
  SELECT coalesce((SELECT x.call_limit FROM itudoo_ai_pilot_private.daily_allowances x WHERE x.business_id=p_business_id AND x.day=v_day),8) INTO v_daily_limit;
  INSERT INTO itudoo_ai_pilot_private.usage AS u(business_id,day,calls) VALUES(p_business_id,v_day,1)
  ON CONFLICT(business_id,day) DO UPDATE SET calls=u.calls+1 WHERE v_unlimited OR u.calls<v_daily_limit;
  IF NOT FOUND THEN v_reason:='daily_limit';
  ELSIF v_policy.budget_micros IS NOT NULL THEN
   INSERT INTO itudoo_ai_pilot_private.monthly_reservations AS m(business_id,month,reserved_micros) VALUES(p_business_id,v_month,v_cost)
   ON CONFLICT(business_id,month) DO UPDATE SET reserved_micros=m.reserved_micros+EXCLUDED.reserved_micros RETURNING reserved_micros INTO v_reserved;
  END IF;
 END IF;
 RETURN jsonb_build_object('allowed',p_operation IS NULL OR v_reason IS NULL,'provider_allowed',v_reason IS NULL,
 'reason',v_reason,'phase1_enabled',v_phase1,'owner_paused',coalesce(v_policy.owner_paused,false),'admin_paused',coalesce(v_policy.provider_paused,false),'month',v_month,'budget_micros',v_policy.budget_micros,'reserved_micros',v_reserved,'warning_percent',coalesce(v_policy.warning_percent,80),
 'warning',coalesce(v_reserved*100>=v_policy.budget_micros*v_policy.warning_percent,false),'tracking_mode',CASE WHEN v_policy.budget_micros IS NULL THEN 'disabled' ELSE 'reserved' END);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_quota(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_quota(uuid,text) TO authenticated;

-- The owner can pause their own provider calls, but cannot modify admin controls or the budget.
CREATE FUNCTION public.itudoo_ai_set_own_pause(p_business_id uuid,p_paused boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM itudoo_ai_pilot_private.require_stock_batch_owner(p_business_id);
 IF p_paused IS NULL THEN RETURN false; END IF;
 INSERT INTO itudoo_ai_pilot_private.monthly_policy(business_id,owner_paused) VALUES(p_business_id,p_paused)
 ON CONFLICT(business_id) DO UPDATE SET owner_paused=EXCLUDED.owner_paused;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_set_own_pause(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_set_own_pause(uuid,boolean) TO authenticated;
