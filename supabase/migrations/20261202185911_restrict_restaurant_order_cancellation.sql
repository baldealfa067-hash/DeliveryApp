DO $$
DECLARE
  definition text := pg_get_functiondef('public.update_order_status(uuid,text,text,integer)'::regprocedure);
  modified text;
BEGIN
  modified := replace(definition,
    'v_is_owner := public.has_restaurant_permission(v_business_id, ''orders'');',
    'v_is_owner := CASE WHEN p_new_status = ''cancelado''
      THEN coalesce(public.is_business_owner(v_business_id), false)
      ELSE public.has_restaurant_permission(v_business_id, ''orders'') END;');
  IF modified = definition THEN RAISE EXCEPTION 'Guarda de permissões do restaurante não encontrada'; END IF;
  EXECUTE modified;

  -- Integration tokens have no restaurant owner session to authorize cancellation.
  definition := pg_get_functiondef('public.apply_partner_order_action(text,uuid,text)'::regprocedure);
  modified := replace(definition, 'WHEN ''completed'' THEN ''concluido'' WHEN ''cancelled'' THEN ''cancelado''',
    'WHEN ''completed'' THEN ''concluido''');
  IF modified = definition THEN RAISE EXCEPTION 'Ação de anulação da integração não encontrada'; END IF;
  EXECUTE modified;
END;
$$;
