-- The web app reads driver profiles but uses authorized RPCs for writes.
-- Removing a column grant alone does not override a table-wide UPDATE grant.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.drivers
  FROM PUBLIC, anon, authenticated;

-- Also remove any independently granted column write privileges.
DO $driver_grants$
DECLARE
  columns_sql text;
BEGIN
  SELECT string_agg(format('%I', attname), ', ' ORDER BY attnum)
  INTO columns_sql
  FROM pg_attribute
  WHERE attrelid = 'public.drivers'::regclass AND attnum > 0 AND NOT attisdropped;

  IF columns_sql IS NOT NULL THEN
    EXECUTE format(
      'REVOKE INSERT (%s), UPDATE (%s) ON public.drivers FROM PUBLIC, anon, authenticated',
      columns_sql, columns_sql
    );
  END IF;
END;
$driver_grants$;
