-- PostgREST runs STABLE RPCs in read-only transactions. Keep locks in the
-- mutating guard, but authorize this history read entirely from its snapshot.
CREATE OR REPLACE FUNCTION public.itudoo_ai_stock_batch_receipts(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=itudoo_ai_pilot_private.require_stock_batch_owner(p_business_id);
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM itudoo_ai_pilot_private.owners o
   WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled
 ) THEN
   RAISE EXCEPTION 'Fase 1 desativada' USING ERRCODE='42501';
 END IF;

 RETURN (
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.at DESC),'[]')
  FROM (
   SELECT id,preview AS lines,applied_at AS at,undone_at,
     itudoo_ai_pilot_private.stock_batch_can_undo(children,applied_at,undone_at) AS can_undo
   FROM itudoo_ai_pilot_private.stock_batches
   WHERE business_id=p_business_id AND actor_id=actor AND applied_at IS NOT NULL
   ORDER BY applied_at DESC LIMIT 25
  ) r
 );
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_stock_batch_receipts(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_stock_batch_receipts(uuid) TO authenticated;
