-- Opt in to the archive separately from the short, filtered conversation.
ALTER TABLE itudoo_ai_pilot_private.owners ADD COLUMN history_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE itudoo_ai_pilot_private.ai_threads (
 business_id uuid NOT NULL, owner_id uuid NOT NULL, id uuid NOT NULL,
 started_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (business_id,owner_id,id)
);
CREATE TABLE itudoo_ai_pilot_private.ai_messages (
 business_id uuid NOT NULL, owner_id uuid NOT NULL, thread_id uuid NOT NULL,
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 request_id uuid NOT NULL, role text NOT NULL CHECK(role IN ('user','assistant','tool')),
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 460),
 locale text NOT NULL CHECK(locale IN ('pt','fr','en')),
 at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (business_id,owner_id,thread_id) REFERENCES itudoo_ai_pilot_private.ai_threads,
 UNIQUE(business_id,owner_id,request_id,role)
);
CREATE INDEX ai_messages_recent ON itudoo_ai_pilot_private.ai_messages(business_id,owner_id,thread_id,seq DESC);
CREATE INDEX ai_messages_expiry ON itudoo_ai_pilot_private.ai_messages(at);

-- Immutable evidence, separate from expiring chat. No raw arguments, money,
-- names, photo, credentials or message body. Only committed records get confirmed.
CREATE TABLE itudoo_ai_pilot_private.ai_activity (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 business_id uuid NOT NULL, owner_id uuid NOT NULL, thread_id uuid,
 tool text NOT NULL, outcome text NOT NULL CHECK(outcome IN
 ('requested','prepared','confirmed','failed','cancelled','expired','undone','undo_failed')),
 request_id uuid NOT NULL, record_id uuid, at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(business_id,owner_id,request_id,tool,outcome)
);
CREATE INDEX ai_activity_recent ON itudoo_ai_pilot_private.ai_activity(business_id,owner_id,seq DESC);
CREATE INDEX ai_activity_thread ON itudoo_ai_pilot_private.ai_activity(business_id,owner_id,thread_id,seq DESC);
CREATE TRIGGER ai_activity_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON itudoo_ai_pilot_private.ai_activity FOR EACH STATEMENT
 EXECUTE FUNCTION itudoo_ai_pilot_private.reject_stock_batch_event_mutation();
ALTER TABLE itudoo_ai_pilot_private.ai_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE itudoo_ai_pilot_private.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE itudoo_ai_pilot_private.ai_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.ai_threads,itudoo_ai_pilot_private.ai_messages,
 itudoo_ai_pilot_private.ai_activity FROM PUBLIC,anon,authenticated,service_role;

-- Only the already validated and redacted RPC writes this short thread.
-- A retry, reset or expiry must not archive a stale turn.
CREATE FUNCTION itudoo_ai_pilot_private.archive_turn() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE turn jsonb:=NEW.turns->-1; req uuid:=NEW.requests[cardinality(NEW.requests)];
BEGIN
 IF req IS NULL OR turn IS NULL OR OLD.requests=NEW.requests OR NEW.generation<>OLD.generation
    OR NOT itudoo_ai_pilot_private.allowed_house(NEW.business_id,NEW.owner_id)
    OR NOT EXISTS(SELECT FROM itudoo_ai_pilot_private.owners WHERE business_id=NEW.business_id
       AND owner_id=NEW.owner_id AND phase1_enabled AND history_enabled)
 THEN RETURN NEW; END IF;
 INSERT INTO itudoo_ai_pilot_private.ai_threads(business_id,owner_id,id)
 VALUES(NEW.business_id,NEW.owner_id,NEW.generation) ON CONFLICT DO NOTHING;
 INSERT INTO itudoo_ai_pilot_private.ai_messages(business_id,owner_id,thread_id,request_id,role,content,locale)
 VALUES (NEW.business_id,NEW.owner_id,NEW.generation,req,'user',turn->>'question',turn->>'locale'),
        (NEW.business_id,NEW.owner_id,NEW.generation,req,'assistant',turn->>'answer',turn->>'locale')
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.archive_turn FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ai_archive_turn AFTER UPDATE OF turns ON itudoo_ai_pilot_private.text_threads
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.archive_turn();

CREATE FUNCTION itudoo_ai_pilot_private.log_action(venue uuid, actor uuid, tool_name text,
 result text, req uuid, record_key uuid, original_thread uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE thread uuid;
BEGIN
 IF NOT itudoo_ai_pilot_private.allowed_house(venue,actor) OR NOT EXISTS(
  SELECT FROM itudoo_ai_pilot_private.owners WHERE business_id=venue AND owner_id=actor AND phase1_enabled AND history_enabled)
 THEN RETURN; END IF;
 SELECT generation INTO thread FROM itudoo_ai_pilot_private.text_threads
  WHERE business_id=venue AND owner_id=actor AND expires_at>now();
 INSERT INTO itudoo_ai_pilot_private.ai_activity(business_id,owner_id,thread_id,tool,outcome,request_id,record_id)
 VALUES (venue,actor,coalesce(original_thread,thread),tool_name,result,req,record_key) ON CONFLICT DO NOTHING;
 IF FOUND AND thread IS NOT NULL AND result='requested' THEN
  -- Reference the operation without copying a receipt, salary, spoken audio or financial result.
  INSERT INTO itudoo_ai_pilot_private.ai_threads(business_id,owner_id,id)
   VALUES(venue,actor,thread) ON CONFLICT DO NOTHING;
  INSERT INTO itudoo_ai_pilot_private.ai_messages(business_id,owner_id,thread_id,request_id,role,content,locale)
   VALUES(venue,actor,thread,req,'tool',tool_name,'pt') ON CONFLICT DO NOTHING;
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.log_action FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION itudoo_ai_pilot_private.capture_action() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b itudoo_ai_pilot_private.stock_batches%ROWTYPE; original uuid; tool_name text:=TG_ARGV[0]; key_id uuid;
BEGIN
 IF TG_TABLE_NAME='stock_batch_events' THEN
  SELECT * INTO STRICT b FROM itudoo_ai_pilot_private.stock_batches WHERE id=NEW.batch_id;
  SELECT thread_id INTO original FROM itudoo_ai_pilot_private.ai_activity
   WHERE business_id=b.business_id AND owner_id=b.actor_id AND request_id=b.request_id AND tool='stock' AND outcome='prepared';
  PERFORM itudoo_ai_pilot_private.log_action(b.business_id,b.actor_id,'stock',
   CASE NEW.event WHEN 'applied' THEN 'confirmed' WHEN 'blocked' THEN 'failed'
    WHEN 'undo_blocked' THEN 'undo_failed' ELSE NEW.event END,b.request_id,b.id,original);
 ELSE
  IF TG_TABLE_NAME='receipt_records' THEN tool_name:=NEW.kind; END IF;
  IF TG_TABLE_NAME IN ('market_draft_requests','market_draft_edits') THEN key_id:=NEW.list_id;
  ELSE key_id:=NEW.request_id; END IF;
  PERFORM itudoo_ai_pilot_private.log_action(NEW.business_id,auth.uid(),tool_name,'confirmed',NEW.request_id,key_id);
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.capture_action FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ai_stock_activity AFTER INSERT ON itudoo_ai_pilot_private.stock_batch_events
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.capture_action('stock');
CREATE TRIGGER ai_list_activity AFTER INSERT ON itudoo_ai_pilot_private.market_draft_requests
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.capture_action('market');
CREATE TRIGGER ai_edit_activity AFTER INSERT ON itudoo_ai_pilot_private.market_draft_edits
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.capture_action('market_edit');
CREATE TRIGGER ai_receipt_activity AFTER INSERT ON itudoo_ai_pilot_private.receipt_records
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.capture_action('receipt');
CREATE TRIGGER ai_supplier_activity AFTER INSERT ON itudoo_ai_pilot_private.supplier_payment_requests
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.capture_action('supplier_payment_review');
CREATE TRIGGER ai_payroll_activity AFTER INSERT ON itudoo_ai_pilot_private.payroll_payment_requests
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.capture_action('payroll_payment_review');
CREATE TRIGGER ai_profile_activity AFTER INSERT ON itudoo_ai_pilot_private.staff_profile_requests
 FOR EACH ROW EXECUTE FUNCTION itudoo_ai_pilot_private.capture_action('staff_profile_review');

CREATE FUNCTION public.itudoo_ai_history(p_business_id uuid,p_operation text,
 p_thread uuid DEFAULT NULL,p_before bigint DEFAULT NULL,p_request_id uuid DEFAULT NULL,p_tool text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; enabled_now boolean; items jsonb;
BEGIN
 PERFORM public.itudoo_ai_require_access(p_business_id);
 actor:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
 IF p_operation IN ('enable','disable') THEN
  UPDATE itudoo_ai_pilot_private.owners SET history_enabled=p_operation='enable'
   WHERE business_id=p_business_id AND owner_id=actor;
 END IF;
 SELECT history_enabled INTO enabled_now FROM itudoo_ai_pilot_private.owners
  WHERE business_id=p_business_id AND owner_id=actor;
 IF NOT enabled_now OR p_operation IN ('status','enable','disable') THEN
  RETURN jsonb_build_object('enabled',enabled_now);
 END IF;
 IF p_operation IN ('requested','cancelled','failed') AND p_request_id IS NOT NULL
   AND p_tool IN ('report','pdf','price_advice','menu_change','payroll_pending_month','voice_report',
    'purchase','expense','supplier_payment_review','payroll_payment_review','staff_profile_review','market','market_edit','stock') THEN
  -- Client telemetry is not a confirmation. No record_id or arbitrary label is accepted.
  IF NOT EXISTS(SELECT FROM itudoo_ai_pilot_private.text_threads WHERE business_id=p_business_id
      AND owner_id=actor AND generation=p_thread AND expires_at>now()) THEN RETURN jsonb_build_object('status','stale'); END IF;
  PERFORM itudoo_ai_pilot_private.log_action(p_business_id,actor,p_tool,p_operation,p_request_id,NULL,p_thread);
 ELSIF p_operation='threads' THEN
  SELECT jsonb_agg(q ORDER BY q.seq DESC) INTO items FROM (
   SELECT * FROM (SELECT DISTINCT ON (thread_id) thread_id,seq,role,content,at FROM itudoo_ai_pilot_private.ai_messages
    WHERE business_id=p_business_id AND owner_id=actor AND role IN ('user','tool') AND at>now()-interval '30 days'
    ORDER BY thread_id,seq DESC
   ) recent WHERE p_before IS NULL OR recent.seq<p_before ORDER BY seq DESC LIMIT 30
  ) q;
 ELSIF p_operation='messages' AND p_thread IS NOT NULL THEN
  SELECT jsonb_agg(q ORDER BY seq) INTO items FROM (
   SELECT seq,role,content,at FROM itudoo_ai_pilot_private.ai_messages
   WHERE business_id=p_business_id AND owner_id=actor AND thread_id=p_thread
     AND at>now()-interval '30 days' AND (p_before IS NULL OR seq<p_before)
   ORDER BY seq DESC LIMIT 60) q;
 ELSIF p_operation='activity' THEN
  SELECT jsonb_agg(q ORDER BY seq DESC) INTO items FROM (
   SELECT seq,tool,outcome,record_id,at,thread_id,owner_id FROM itudoo_ai_pilot_private.ai_activity
    WHERE business_id=p_business_id AND owner_id=actor AND (p_thread IS NULL OR thread_id=p_thread)
     AND (p_before IS NULL OR seq<p_before)
   ORDER BY seq DESC LIMIT 30) q;
 ELSE RAISE EXCEPTION 'Operação inválida' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('enabled',true,'items',coalesce(items,'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_history FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_history TO authenticated;

-- No AI call. Expiration records are idempotent and do not apply or cancel stock.
SELECT cron.schedule('itudoo-ai-history-expiry','*/5 * * * *',$job$
 INSERT INTO itudoo_ai_pilot_private.ai_activity(business_id,owner_id,thread_id,tool,outcome,request_id,record_id,at)
 SELECT a.business_id,a.owner_id,a.thread_id,'stock','expired',a.request_id,b.id,b.expires_at
 FROM itudoo_ai_pilot_private.ai_activity a JOIN itudoo_ai_pilot_private.stock_batches b ON b.id=a.record_id
 WHERE a.tool='stock' AND a.outcome='prepared' AND b.expires_at<=now()
  AND b.applied_at IS NULL AND b.cancelled_at IS NULL
  AND NOT EXISTS(SELECT FROM itudoo_ai_pilot_private.ai_activity e WHERE e.business_id=a.business_id
    AND e.owner_id=a.owner_id AND e.request_id=a.request_id AND e.tool='stock' AND e.outcome IN ('expired','failed'))
 ON CONFLICT DO NOTHING;
 DELETE FROM itudoo_ai_pilot_private.ai_messages WHERE at<=now()-interval '30 days';
 DELETE FROM itudoo_ai_pilot_private.ai_threads t WHERE NOT EXISTS(
  SELECT FROM itudoo_ai_pilot_private.ai_messages m WHERE m.business_id=t.business_id AND m.owner_id=t.owner_id AND m.thread_id=t.id);
$job$);

-- The existing menu editor updates menu_items under the owner's normal RLS.
-- X-Client-Info is only a correlation hint. It cannot authorize an UPDATE or
-- create a confirmation without a real change to the matching restaurant.
CREATE FUNCTION itudoo_ai_pilot_private.capture_menu_edit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tag text:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-client-info';
BEGIN
 IF tag ~ '^itudoo-menu/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND itudoo_ai_pilot_private.allowed_house(NEW.business_id,auth.uid()) THEN
  PERFORM itudoo_ai_pilot_private.log_action(NEW.business_id,auth.uid(),'menu_change','confirmed',split_part(tag,'/',2)::uuid,NEW.id);
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.capture_menu_edit FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ai_menu_evidence AFTER UPDATE OF name,price ON public.menu_items
 FOR EACH ROW WHEN (NEW.business_id='68acd885-2cde-44c9-b174-2525a9091b7d' AND
    (NEW.name IS DISTINCT FROM OLD.name OR NEW.price IS DISTINCT FROM OLD.price))
 EXECUTE FUNCTION itudoo_ai_pilot_private.capture_menu_edit();
