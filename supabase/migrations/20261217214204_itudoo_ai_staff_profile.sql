-- Payroll registry only. This RPC never creates a login, PIN, role, team membership or payment.
CREATE TABLE itudoo_ai_pilot_private.staff_profile_requests (
  request_id uuid PRIMARY KEY REFERENCES public.restaurant_employees(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.profiles(id),
  fingerprint bytea NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE itudoo_ai_pilot_private.staff_profile_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.staff_profile_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.itudoo_ai_create_staff_profile(
 p_business_id uuid,p_request_id uuid,p_name text,p_started_on date,p_monthly_salary numeric,
 p_first_month_salary numeric,p_confirmed boolean,p_category_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=auth.uid();
 display_name text:=btrim(regexp_replace(normalize(p_name,NFC),'[[:space:]]+',' ','g'));
 normalized_name text;
 fingerprint bytea;
 previous itudoo_ai_pilot_private.staff_profile_requests%ROWTYPE;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
 OR NOT EXISTS (SELECT 1 FROM itudoo_ai_pilot_private.owners o
  WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled FOR SHARE) THEN
  RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
 IF p_request_id IS NULL OR p_confirmed IS DISTINCT FROM true OR NOT coalesce(
  char_length(display_name) BETWEEN 1 AND 120 AND display_name ~ '[[:alpha:]]' AND display_name !~ '[[:cntrl:]@]'
  AND p_started_on BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'
  AND p_monthly_salary BETWEEN 1 AND 9999999999999 AND p_monthly_salary=trunc(p_monthly_salary)
  AND p_first_month_salary BETWEEN 0 AND 9999999999999 AND p_first_month_salary=trunc(p_first_month_salary),false) THEN
  RAISE EXCEPTION 'Confirma os dados do perfil salarial' USING ERRCODE='22023';
 END IF;

 fingerprint:=sha256(convert_to(jsonb_build_array(display_name,p_started_on,p_monthly_salary,
   p_first_month_salary,p_category_id)::text,'UTF8'));
 PERFORM pg_advisory_xact_lock(hashtextextended('itudoo_ai_staff_request:'||p_request_id::text,0));
 SELECT * INTO previous FROM itudoo_ai_pilot_private.staff_profile_requests r WHERE r.request_id=p_request_id;
 IF FOUND THEN
  IF previous.business_id IS DISTINCT FROM p_business_id OR previous.fingerprint IS DISTINCT FROM fingerprint THEN
   RAISE EXCEPTION 'Referência já utilizada' USING ERRCODE='PT409';
  END IF;
  RETURN jsonb_build_object('status','created','id',p_request_id);
 END IF;

 -- The payroll registry already permits legitimate homonyms. Refuse them on this AI path;
 -- the owner can distinguish people manually in the registry. Do not merge or link by name.
 PERFORM pg_advisory_xact_lock(hashtextextended('itudoo_ai_staff_business:'||p_business_id::text,0));
 normalized_name:=itudoo_ai_pilot_private.stock_key(display_name);
 IF EXISTS (SELECT 1 FROM public.restaurant_employees e WHERE e.business_id=p_business_id
  AND itudoo_ai_pilot_private.stock_key(btrim(regexp_replace(normalize(e.name,NFC),'[[:space:]]+',' ','g')))=normalized_name) THEN
  RETURN jsonb_build_object('status','duplicate_name');
 END IF;
 IF p_category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.restaurant_employee_categories ca
  WHERE ca.business_id=p_business_id AND ca.id=p_category_id FOR KEY SHARE) THEN
  RAISE EXCEPTION 'Categoria inválida' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.restaurant_employees(id,business_id,name,started_on,monthly_salary,first_month_salary,category_id)
 VALUES(p_request_id,p_business_id,display_name,p_started_on,p_monthly_salary,p_first_month_salary,p_category_id);
 INSERT INTO itudoo_ai_pilot_private.staff_profile_requests(request_id,business_id,fingerprint)
 VALUES(p_request_id,p_business_id,fingerprint);
 RETURN jsonb_build_object('status','created','id',p_request_id);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_create_staff_profile(uuid,uuid,text,date,numeric,numeric,boolean,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_create_staff_profile(uuid,uuid,text,date,numeric,numeric,boolean,uuid) TO authenticated;
