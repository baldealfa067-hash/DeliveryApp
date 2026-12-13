-- This migration installs a guard only. It does not update any payment settings.
CREATE FUNCTION public.guard_restaurant_orange_money_destination()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  claims jsonb := coalesce(auth.jwt(), '{}'::jsonb);
  methods jsonb;
  time_now numeric := extract(epoch FROM clock_timestamp());
  has_password boolean;
  has_totp boolean;
  prior_owner uuid;
  current_owner uuid := NEW.user_id;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.profile_type IS DISTINCT FROM 'business' AND NEW.profile_type IS DISTINCT FROM 'business' THEN
      RETURN NEW;
    END IF;
    IF ROW(OLD.merchant_code, OLD.payment_number, OLD.orange_money_method)
        IS NOT DISTINCT FROM ROW(NEW.merchant_code, NEW.payment_number, NEW.orange_money_method)
      AND (OLD.profile_type IS NOT DISTINCT FROM NEW.profile_type OR
           (NEW.merchant_code IS NULL AND NEW.payment_number IS NULL AND NEW.orange_money_method IS NULL)) THEN
      RETURN NEW;
    END IF;
    IF OLD.profile_type = 'business' THEN prior_owner := OLD.user_id; END IF;
  ELSE
    IF NEW.profile_type IS DISTINCT FROM 'business' OR
       (NEW.merchant_code IS NULL AND NEW.payment_number IS NULL AND NEW.orange_money_method IS NULL)
    THEN RETURN NEW; END IF;
  END IF;

  -- Maintenance via a database-owner connection remains possible, e.g. a
  -- restore. This exception cannot be reached through PostgREST service_role.
  IF NOT (session_user IN ('postgres', 'supabase_admin') AND
          current_setting('role', true) IN ('none', 'postgres', 'supabase_admin') AND
          claims = '{}'::jsonb) THEN
    methods := CASE WHEN jsonb_typeof(claims->'amr') = 'array' THEN claims->'amr' ELSE '[]'::jsonb END;
    SELECT coalesce(bool_or(method = 'password'), false), coalesce(bool_or(method = 'totp'), false)
    INTO has_password, has_totp
    FROM (
      SELECT entry->>'method' AS method,
        CASE WHEN jsonb_typeof(entry->'timestamp') = 'number' THEN (entry->>'timestamp')::numeric END AS verified_at
      FROM jsonb_array_elements(methods) AS e(entry)
    ) AS proof
    WHERE verified_at BETWEEN time_now - 300 AND time_now + 30;

    IF auth.uid() IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated' OR
       claims->>'aal' IS DISTINCT FROM 'aal2' OR NOT has_password OR NOT has_totp THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'orange_money_confirmation_required';
    END IF;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link)
  SELECT DISTINCT recipient, 'orange_money_changed', 'Dados Orange Money alterados',
    'A forma de receber pagamentos desta conta mudou. Se não reconheces esta alteração, verifica as definições e contacta o suporte.',
    '/painel-loja/editar?section=payments'
  FROM unnest(ARRAY[prior_owner, current_owner]) AS owners(recipient)
  WHERE recipient IS NOT NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_restaurant_orange_money_destination() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_guard_orange_money_destination
AFTER INSERT OR UPDATE OF merchant_code, payment_number, orange_money_method, profile_type ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_restaurant_orange_money_destination();
