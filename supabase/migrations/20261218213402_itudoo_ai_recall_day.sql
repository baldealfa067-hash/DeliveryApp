-- Private, opt-in read of recent text exchanges, by civil date in Bissau.
-- No tool markers, action replay, business writes or provider calls.
CREATE FUNCTION public.itudoo_ai_recall_day(p_business_id uuid,p_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; items jsonb;
BEGIN
 PERFORM public.itudoo_ai_require_access(p_business_id);
 actor:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
 IF NOT EXISTS(SELECT FROM itudoo_ai_pilot_private.owners
    WHERE business_id=p_business_id AND owner_id=actor AND phase1_enabled AND history_enabled)
 THEN RETURN jsonb_build_object('enabled',false); END IF;
 IF p_day IS NULL OR p_day>(now() AT TIME ZONE 'Africa/Bissau')::date
    OR p_day<(now() AT TIME ZONE 'Africa/Bissau')::date-30
 THEN RETURN jsonb_build_object('enabled',true,'items','[]'::jsonb); END IF;
 SELECT jsonb_agg(jsonb_build_object('question',recent.question,'answer',recent.answer)
    ORDER BY recent.seq) INTO items FROM (
   SELECT q.content AS question,a.content AS answer,q.seq
   FROM itudoo_ai_pilot_private.ai_messages q
   JOIN itudoo_ai_pilot_private.ai_messages a ON a.business_id=q.business_id
    AND a.owner_id=q.owner_id AND a.thread_id=q.thread_id AND a.request_id=q.request_id
    AND a.role='assistant' AND a.at>now()-interval '30 days'
   WHERE q.business_id=p_business_id AND q.owner_id=actor AND q.role='user'
    AND q.at>now()-interval '30 days'
    AND q.at >= (p_day::timestamp AT TIME ZONE 'Africa/Bissau')
    AND q.at < ((p_day+1)::timestamp AT TIME ZONE 'Africa/Bissau')
   ORDER BY q.seq DESC LIMIT 4
 ) recent;
 RETURN jsonb_build_object('enabled',true,'items',coalesce(items,'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_recall_day(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_recall_day(uuid,date) TO authenticated;
