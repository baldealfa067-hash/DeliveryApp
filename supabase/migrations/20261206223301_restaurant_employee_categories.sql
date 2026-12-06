
CREATE TABLE public.restaurant_employee_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id),
  name text NOT NULL CHECK (
    char_length(btrim(name)) BETWEEN 1 AND 120
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id)
);

CREATE UNIQUE INDEX restaurant_employee_categories_unique_name
ON public.restaurant_employee_categories (
  business_id, lower(btrim(name))
);

ALTER TABLE public.restaurant_employees
ADD COLUMN category_id uuid;

ALTER TABLE public.restaurant_employees
ADD CONSTRAINT restaurant_employees_category_fk
FOREIGN KEY (business_id, category_id)
REFERENCES public.restaurant_employee_categories (business_id, id)
ON DELETE RESTRICT;

CREATE INDEX restaurant_employees_category_idx
ON public.restaurant_employees (business_id, category_id);

ALTER TABLE public.restaurant_employee_categories
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.restaurant_employee_categories
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.restaurant_employee_categories
TO authenticated;

GRANT INSERT (business_id, name)
ON public.restaurant_employee_categories
TO authenticated;

GRANT UPDATE (name)
ON public.restaurant_employee_categories
TO authenticated;

GRANT INSERT (category_id), UPDATE (category_id)
ON public.restaurant_employees
TO authenticated;

CREATE POLICY employee_categories_select
ON public.restaurant_employee_categories
FOR SELECT TO authenticated
USING (public.is_business_owner(business_id));

CREATE POLICY employee_categories_insert
ON public.restaurant_employee_categories
FOR INSERT TO authenticated
WITH CHECK (public.is_business_owner(business_id));

CREATE POLICY employee_categories_update
ON public.restaurant_employee_categories
FOR UPDATE TO authenticated
USING (public.is_business_owner(business_id))
WITH CHECK (public.is_business_owner(business_id));

CREATE POLICY employee_category_assignment
ON public.restaurant_employees
FOR UPDATE TO authenticated
USING (public.is_business_owner(business_id))
WITH CHECK (public.is_business_owner(business_id));
