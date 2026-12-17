-- One recent text thread per opted-in owner and restaurant. No direct API
-- access to its table and no photos, tool results or accounting records.
CREATE TABLE itudoo_ai_pilot_private.text_threads (
 business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 turns jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(turns)='array' AND jsonb_array_length(turns)<=6),
 requests uuid[] NOT NULL DEFAULT ARRAY[]::uuid[] CHECK (cardinality(requests)<=32),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
 PRIMARY KEY(business_id,owner_id)
);
CREATE INDEX itudoo_ai_text_threads_expiry ON itudoo_ai_pilot_private.text_threads(expires_at);
ALTER TABLE itudoo_ai_pilot_private.text_threads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.text_threads FROM PUBLIC,anon,authenticated,service_role;

-- The authenticated caller must be current owner, not simply an employee,
-- and opted into Phase 1 for this restaurant. No actor ID comes from input.
CREATE FUNCTION public.itudoo_ai_text_thread(p_business_id uuid, p_operation text,
 p_generation uuid DEFAULT NULL, p_request_id uuid DEFAULT NULL, p_turn jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=CASE WHEN p_operation='reset' THEN itudoo_ai_pilot_private.require_stock_batch_owner(p_business_id)
  ELSE itudoo_ai_pilot_private.require_phase1_owner(p_business_id) END;
 item itudoo_ai_pilot_private.text_threads%ROWTYPE;
 q text; a text; l text; normalized text;
BEGIN
 IF p_operation IS NULL OR p_operation NOT IN ('load','append','reset')
    OR (p_operation<>'load' AND p_generation IS NULL)
    OR (p_operation='append' AND (p_request_id IS NULL OR jsonb_typeof(p_turn) IS DISTINCT FROM 'object'
      OR octet_length(p_turn::text)>5000))
 THEN RETURN jsonb_build_object('status','invalid'); END IF;

 -- Lock and materialize an empty generation before loading it. An append from
 -- an expired or reset generation cannot create a new thread or regain access.
 INSERT INTO itudoo_ai_pilot_private.text_threads(business_id,owner_id) VALUES(p_business_id,actor)
 ON CONFLICT(business_id,owner_id) DO NOTHING;
 SELECT * INTO item FROM itudoo_ai_pilot_private.text_threads
 WHERE business_id=p_business_id AND owner_id=actor FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale'); END IF;
 IF item.expires_at<=now() THEN
  UPDATE itudoo_ai_pilot_private.text_threads SET generation=gen_random_uuid(),turns='[]'::jsonb,requests=ARRAY[]::uuid[],expires_at=now()+interval '7 days'
  WHERE business_id=p_business_id AND owner_id=actor RETURNING * INTO item;
 END IF;
 IF p_operation='load' THEN
  RETURN jsonb_build_object('status','ok','generation',item.generation,'turns',item.turns);
 END IF;
 IF item.generation<>p_generation THEN RETURN jsonb_build_object('status','stale'); END IF;
 IF p_operation='reset' THEN
  -- Keep only a new empty generation (no conversation content).
  UPDATE itudoo_ai_pilot_private.text_threads SET generation=gen_random_uuid(),turns='[]'::jsonb,requests=ARRAY[]::uuid[],expires_at=now()+interval '7 days'
  WHERE business_id=p_business_id AND owner_id=actor RETURNING * INTO item;
  RETURN jsonb_build_object('status','ok','generation',item.generation,'turns',item.turns);
 END IF;
 IF p_request_id=ANY(item.requests) THEN RETURN jsonb_build_object('status','ok'); END IF;
 IF jsonb_typeof(p_turn->'question') IS DISTINCT FROM 'string' OR jsonb_typeof(p_turn->'answer') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_turn->'locale') IS DISTINCT FROM 'string'
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 q:=btrim(p_turn->>'question'); a:=btrim(p_turn->>'answer'); l:=p_turn->>'locale';
 normalized:=lower(q||E'\n'||a);
 IF length(q) NOT BETWEEN 1 AND 360 OR length(a) NOT BETWEEN 1 AND 460 OR l NOT IN ('pt','fr','en')
    OR normalized ~ '(secret|sécret|senha|password|passwd|pwd|api[ _-]*key|bearer|token|jwt|sk-[a-z0-9_-]{6,}|email|e-mail|telefone|téléphone|phone|morada|adresse|address|cartão|credit card|iban|https?://|data:|blob:|fcfa|cfa|xof|[a-z0-9._+-]+@[a-z0-9.-]+[.][a-z]{2,}|[a-z0-9_-]{48,}|([[:digit:]][ +.()/-]*){7,})'
 THEN RETURN jsonb_build_object('status','excluded'); END IF;
 UPDATE itudoo_ai_pilot_private.text_threads SET
   turns=(SELECT jsonb_agg(v ORDER BY n) FROM (
    SELECT v,n FROM jsonb_array_elements(item.turns||jsonb_build_array(jsonb_build_object('question',q,'answer',a,'locale',l)))
      WITH ORDINALITY AS elem(v,n) ORDER BY n DESC LIMIT 6) bounded),
   requests=(item.requests||p_request_id)[greatest(1,cardinality(item.requests)-30):],
   expires_at=now()+interval '7 days'
 WHERE business_id=p_business_id AND owner_id=actor;
 RETURN jsonb_build_object('status','ok');
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_text_thread(uuid,text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_text_thread(uuid,text,uuid,uuid,jsonb) TO authenticated;

-- Physical expiry, plus the RPC's immediate logical expiry on any read.
-- Do not expose scheduled work or the supporting table to a client role.
SELECT cron.schedule('itudoo-ai-text-thread-expiry','49 * * * *',
 $job$DELETE FROM itudoo_ai_pilot_private.text_threads WHERE expires_at<=now();$job$);
