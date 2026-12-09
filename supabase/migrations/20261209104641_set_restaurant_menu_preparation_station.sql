CREATE FUNCTION public.set_restaurant_menu_preparation_station(p_business_id uuid,p_menu_item_id uuid,p_station text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Só o administrador do restaurante pode mudar o destino dos produtos.' USING ERRCODE='42501';
  END IF;
  IF p_station IS NULL OR p_station NOT IN ('kitchen','bar') THEN
    RAISE EXCEPTION 'Escolhe Cozinha ou Bar.' USING ERRCODE='22023';
  END IF;

  UPDATE public.menu_items
    SET preparation_station=p_station
    WHERE business_id=p_business_id AND id=p_menu_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este produto não pertence ao menu do restaurante.' USING ERRCODE='PT404';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_restaurant_menu_preparation_station(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_restaurant_menu_preparation_station(uuid,uuid,text) TO authenticated;
