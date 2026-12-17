-- Private attachments and replay records for the Ak House owner pilot.
CREATE TABLE itudoo_ai_pilot_private.receipt_records (
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  recorded_by uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('purchase','expense')),
  fingerprint bytea NOT NULL,
  mime text,
  photo bytea,
  photo_digest bytea GENERATED ALWAYS AS (sha256(photo)) STORED,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, request_id),
  UNIQUE (business_id, photo_digest),
  CHECK ((photo IS NULL AND mime IS NULL) OR (photo IS NOT NULL AND mime IS NOT NULL
      AND mime IN ('image/jpeg','image/png','image/webp') AND octet_length(photo) BETWEEN 12 AND 4000000))
);
ALTER TABLE itudoo_ai_pilot_private.receipt_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE itudoo_ai_pilot_private.receipt_records FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.itudoo_ai_record_receipt(
 p_business_id uuid,p_request_id uuid,p_kind text,p_date date,p_method text,
 p_amount numeric,p_description text DEFAULT NULL,p_supplier_id uuid DEFAULT NULL,
 p_lines jsonb DEFAULT NULL,p_photo text DEFAULT NULL,p_new_products jsonb DEFAULT NULL,p_expense_kind text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 actor uuid := auth.uid();
 existing bytea;
 fingerprint bytea;
 photo bytea;
 mime text;
 prefix text;
 draft_product record;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
 OR NOT EXISTS (SELECT 1 FROM itudoo_ai_pilot_private.owners o
   WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled FOR SHARE) THEN
   RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
 IF p_request_id IS NULL OR p_date IS NULL OR p_date>public.restaurant_business_day(now())
   OR p_kind IS NULL OR p_kind NOT IN ('purchase','expense')
   OR p_amount IS NULL OR NOT (p_amount BETWEEN 1 AND 999999999 AND p_amount=trunc(p_amount))
   OR NOT coalesce(p_method IN ('cash','orange_money') OR (p_kind='purchase' AND p_method='unpaid'),false) THEN
   RAISE EXCEPTION 'Comprovativo inválido' USING ERRCODE='22023';
 END IF;
 IF p_photo IS NOT NULL THEN
   IF char_length(p_photo)>5333360 OR p_photo !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$' THEN
     RAISE EXCEPTION 'Fotografia inválida' USING ERRCODE='22023';
   END IF;
   mime:=substring(split_part(p_photo,';',1),6);
   photo:=decode(split_part(p_photo,',',2),'base64');
   prefix:=encode(substring(photo,1,12),'hex');
   IF octet_length(photo) NOT BETWEEN 12 AND 4000000 OR NOT
       ((mime='image/jpeg' AND prefix LIKE 'ffd8ff%') OR
        (mime='image/png' AND prefix LIKE '89504e470d0a1a0a%') OR
        (mime='image/webp' AND prefix LIKE '52494646________57454250')) THEN
     RAISE EXCEPTION 'Fotografia inválida' USING ERRCODE='22023';
   END IF;
 END IF;

 fingerprint:=sha256(convert_to(jsonb_build_array(p_kind,p_date,p_method,p_amount,p_description,p_supplier_id,p_lines,p_new_products,p_expense_kind,
    CASE WHEN photo IS NOT NULL THEN encode(sha256(photo),'hex') ELSE NULL END,mime)::text,'UTF8'));
 PERFORM pg_advisory_xact_lock(hashtextextended('itudoo_ai_receipt:'||p_business_id::text||':'||p_request_id::text,0));
 SELECT r.fingerprint INTO existing FROM itudoo_ai_pilot_private.receipt_records r
   WHERE r.business_id=p_business_id AND r.request_id=p_request_id;
 IF FOUND THEN
   IF existing IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Referência já utilizada' USING ERRCODE='PT409'; END IF;
   RETURN jsonb_build_object('status','saved','id',p_request_id,'has_photo',photo IS NOT NULL);
 END IF;

 IF p_kind='purchase' THEN
   -- Match the existing per-restaurant catalogue lock; the normalized unique index is the final guard.
   IF p_new_products IS NOT NULL THEN
     PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::text,33));
   END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_purchase:'||p_business_id,0));
   IF p_supplier_id IS NULL OR p_expense_kind IS NOT NULL OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array'
      OR EXISTS (SELECT 1 FROM public.restaurant_purchases WHERE id=p_request_id) THEN
      RAISE EXCEPTION 'Compra inválida' USING ERRCODE='22023';
   END IF;
   IF p_new_products IS NOT NULL THEN
     IF jsonb_typeof(p_new_products) IS DISTINCT FROM 'array' THEN
       RAISE EXCEPTION 'Produtos novos inválidos' USING ERRCODE='22023';
     END IF;
     IF jsonb_array_length(p_new_products) NOT BETWEEN 1 AND 10 THEN
       RAISE EXCEPTION 'Produtos novos inválidos' USING ERRCODE='22023';
     END IF;
     FOR draft_product IN
        SELECT * FROM jsonb_to_recordset(p_new_products) AS d(id uuid,name text,unit text,kind text,track_inventory boolean)
        ORDER BY id
     LOOP
       IF draft_product.id IS NULL OR NOT coalesce(char_length(btrim(draft_product.name)) BETWEEN 1 AND 120
          AND char_length(btrim(draft_product.unit)) BETWEEN 1 AND 30
          AND draft_product.kind IN ('ingredient','resale','consumable'),false)
          OR draft_product.track_inventory IS NULL
          OR (SELECT count(*) FROM jsonb_array_elements(p_lines) l WHERE l->>'product_id'=draft_product.id::text)<>1
          OR EXISTS (SELECT 1 FROM public.restaurant_products pr WHERE pr.business_id=p_business_id
              AND itudoo_ai_pilot_private.stock_key(pr.name)=itudoo_ai_pilot_private.stock_key(draft_product.name)) THEN
         RAISE EXCEPTION 'Produto novo inválido ou existente; revê o catálogo' USING ERRCODE='22023';
       END IF;
       INSERT INTO public.restaurant_products(id,business_id,name,unit,kind,track_inventory)
        VALUES(draft_product.id,p_business_id,btrim(draft_product.name),btrim(draft_product.unit),draft_product.kind,draft_product.track_inventory);
     END LOOP;
   END IF;
   PERFORM public.record_restaurant_purchase(p_request_id,p_business_id,p_supplier_id,p_date,p_lines,
     CASE WHEN p_method='unpaid' THEN NULL ELSE p_method END);
   IF NOT EXISTS (SELECT 1 FROM public.restaurant_purchases p WHERE p.id=p_request_id AND p.business_id=p_business_id AND p.total=p_amount) THEN
     RAISE EXCEPTION 'O total do comprovativo não coincide com as linhas' USING ERRCODE='22023';
   END IF;
 ELSE
   -- Accept an explicit operational or personal expense; never infer a withdrawal/payment from the transaction.
   IF NOT coalesce(p_expense_kind IN ('operational','personal'),false)
      OR NOT coalesce(char_length(btrim(p_description)) BETWEEN 1 AND 300,false)
      OR p_supplier_id IS NOT NULL OR p_lines IS NOT NULL OR p_new_products IS NOT NULL THEN
     RAISE EXCEPTION 'Despesa inválida' USING ERRCODE='22023';
   END IF;
   INSERT INTO public.restaurant_expenses(id,business_id,spent_on,kind,description,amount,payment_method,recorded_by)
     VALUES(p_request_id,p_business_id,p_date,p_expense_kind,btrim(p_description),p_amount,p_method,actor);
 END IF;

 INSERT INTO itudoo_ai_pilot_private.receipt_records(business_id,request_id,recorded_by,kind,fingerprint,mime,photo)
  VALUES(p_business_id,p_request_id,actor,p_kind,fingerprint,mime,photo);
 RETURN jsonb_build_object('status','saved','id',p_request_id,'has_photo',photo IS NOT NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_record_receipt(uuid,uuid,text,date,text,numeric,text,uuid,jsonb,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_record_receipt(uuid,uuid,text,date,text,numeric,text,uuid,jsonb,text,jsonb,text) TO authenticated;

-- Remains readable to the current owner even if AI is later paused or disabled.
CREATE FUNCTION public.itudoo_ai_read_receipt_photo(p_business_id uuid,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
   RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('mime',r.mime,'data',replace(encode(r.photo,'base64'), E'\n','')) INTO result
 FROM itudoo_ai_pilot_private.receipt_records r
 WHERE r.business_id=p_business_id AND r.request_id=p_request_id AND r.photo IS NOT NULL;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_read_receipt_photo(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_read_receipt_photo(uuid,uuid) TO authenticated;

CREATE FUNCTION public.itudoo_ai_list_receipt_photos(p_business_id uuid,p_kind text,p_ids uuid[])
RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid[];
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
   RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
 IF p_kind NOT IN ('purchase','expense') OR coalesce(cardinality(p_ids),0)>200 THEN
   RAISE EXCEPTION 'Lista inválida' USING ERRCODE='22023';
 END IF;
 SELECT coalesce(array_agg(r.request_id),ARRAY[]::uuid[]) INTO result
 FROM itudoo_ai_pilot_private.receipt_records r
 WHERE r.business_id=p_business_id AND r.kind=p_kind AND r.request_id=ANY(p_ids) AND r.photo IS NOT NULL;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_list_receipt_photos(uuid,text,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_list_receipt_photos(uuid,text,uuid[]) TO authenticated;
