CREATE FUNCTION public.restaurant_business_day(p_at timestamptz)
RETURNS date LANGUAGE sql IMMUTABLE STRICT SET search_path = ''
AS $$
  SELECT ((p_at AT TIME ZONE 'Africa/Bissau') - interval '8 hours')::date;
$$;

CREATE FUNCTION public.restaurant_business_day_start(p_day date)
RETURNS timestamptz LANGUAGE sql IMMUTABLE STRICT SET search_path = ''
AS $$
  SELECT (p_day + time '08:00') AT TIME ZONE 'Africa/Bissau';
$$;

REVOKE ALL ON FUNCTION public.restaurant_business_day(timestamptz),
  public.restaurant_business_day_start(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restaurant_business_day(timestamptz),
  public.restaurant_business_day_start(date) TO authenticated, service_role;

DO $migration$
DECLARE
  edit record;
  definition text;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('public.get_business_sales_stats(uuid)',
      '(now() AT TIME ZONE ''Africa/Bissau'')::date', 'public.restaurant_business_day(now())'),
    ('public.get_business_sales_stats(uuid)',
      '(s.sold_at AT TIME ZONE ''Africa/Bissau'')::date', 'public.restaurant_business_day(s.sold_at)'),
    ('public.get_business_sales_stats(uuid)',
      '(local_today + 1)::timestamp AT TIME ZONE ''Africa/Bissau''', 'public.restaurant_business_day_start(local_today + 1)'),
    ('public.get_business_daily_sales(uuid,integer)',
      '(now() AT TIME ZONE ''Africa/Bissau'')::date', 'public.restaurant_business_day(now())'),
    ('public.get_business_daily_sales(uuid,integer)',
      '(s.sold_at AT TIME ZONE ''Africa/Bissau'')::date', 'public.restaurant_business_day(s.sold_at)'),
    ('public.get_business_daily_sales(uuid,integer)',
      '(local_today - number_of_days + 1)::timestamp AT TIME ZONE ''Africa/Bissau''', 'public.restaurant_business_day_start(local_today - number_of_days + 1)'),
    ('public.get_business_daily_sales(uuid,integer)',
      '(local_today + 1)::timestamp AT TIME ZONE ''Africa/Bissau''', 'public.restaurant_business_day_start(local_today + 1)'),
    ('public.get_restaurant_cashier_day(uuid,date)',
      'p_day::timestamp AT TIME ZONE ''Africa/Bissau''', 'public.restaurant_business_day_start(p_day)'),
    ('public.get_restaurant_cashier_day(uuid,date)',
      '(p_day+1)::timestamp AT TIME ZONE ''Africa/Bissau''', 'public.restaurant_business_day_start(p_day + 1)'),
    ('public.get_restaurant_cashier_receipts(uuid,date)',
      'p_day::timestamp AT TIME ZONE ''Africa/Bissau''', 'public.restaurant_business_day_start(p_day)'),
    ('public.get_restaurant_cashier_receipts(uuid,date)',
      '(p_day+1)::timestamp AT TIME ZONE ''Africa/Bissau''', 'public.restaurant_business_day_start(p_day + 1)'),
    ('public.save_restaurant_cashier_count(uuid,date,numeric,numeric)',
      '(now() AT TIME ZONE ''Africa/Bissau'')::date', 'public.restaurant_business_day(now())'),
    ('public.get_restaurant_sales_shift(uuid)',
      '(s.starts_at AT TIME ZONE ''Africa/Bissau'')::date=(now() AT TIME ZONE ''Africa/Bissau'')::date',
      'public.restaurant_business_day(s.starts_at)=public.restaurant_business_day(now())')
  ) AS changes(signature, old_expression, new_expression)
  LOOP
    definition := pg_get_functiondef(edit.signature::regprocedure);
    IF strpos(definition,edit.old_expression)=0 THEN
      RAISE EXCEPTION 'Missing business-day expression in %: %',edit.signature,edit.old_expression;
    END IF;
    EXECUTE replace(definition,edit.old_expression,edit.new_expression);
  END LOOP;
END;
$migration$;

-- The default midnight end of an active shift follows the new closing time.
-- Keep explicitly scheduled end times and already closed shifts intact.
UPDATE public.restaurant_sales_shift_reports s
SET ends_at = public.restaurant_business_day_start(public.restaurant_business_day(s.starts_at) + 1)
WHERE public.restaurant_business_day(s.starts_at)=public.restaurant_business_day(now())
  AND s.ends_at = ((public.restaurant_business_day(s.starts_at)+1)::timestamp AT TIME ZONE 'Africa/Bissau');
