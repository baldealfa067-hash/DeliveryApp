import pathlib,sys
root=pathlib.Path(sys.argv[1])/'supabase/migrations'
r=lambda file:(root/file).read_text()
print("""
CREATE TABLE public.profiles(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,name text,category text,phone text,location text,profile_type text);
CREATE FUNCTION public.is_business_owner(p_business_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$select exists (select 1 from public.profiles p where p.id=$1 and p.user_id=auth.uid())$$;
CREATE FUNCTION public.has_role(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$select false$$;
CREATE TABLE public.menu_items(id uuid PRIMARY KEY,business_id uuid,name text,stock_qty integer,track_stock boolean,price numeric);
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE(price) ON public.menu_items TO authenticated;
CREATE POLICY fixture_editor ON public.menu_items FOR ALL TO authenticated USING(public.is_business_owner(business_id));
CREATE TABLE public.stock_adjustments(menu_item_id uuid,delta integer,qty_antes integer,qty_depois integer,motivo text,created_by uuid);
CREATE FUNCTION public.restaurant_business_day(timestamptz) RETURNS date LANGUAGE sql STABLE AS $$select (($1 at time zone 'Africa/Bissau')-interval '8 hours')::date$$;
CREATE FUNCTION public.get_restaurant_product_sales(uuid,date,date) RETURNS TABLE(product_key text,name text,sold_units numeric,revenue numeric) LANGUAGE sql AS $$SELECT null::text,null::text,null::numeric,null::numeric WHERE false$$;
""")
t=r('20261126165518_restaurant_team_permissions.sql')
print(t[:t.index('CREATE FUNCTION public.list_restaurant_team')])
print("REVOKE ALL ON FUNCTION public.get_my_restaurant_team_access() FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_my_restaurant_team_access() TO authenticated;")
print(r('20261205175627_restaurant_product_catalog.sql'))
ops=r('20261205181825_restaurant_operations.sql')
stop=ops.index('DO $$')
print(ops[:stop])
print('ALTER TABLE public.restaurant_products ADD COLUMN purchase_by_weight boolean NOT NULL DEFAULT false;')
menu=r('20260915160000_fase2_1_stock_atomico_e_numero_de_pedido.sql')
print(menu[menu.index("CREATE OR REPLACE FUNCTION public.set_menu_item_stock"):menu.index("-- 5. Cancelar devolve o stock")])
w=r('20261209110538_restaurant_weighted_purchase_inventory.sql')
print(w[w.index("CREATE FUNCTION public.adjust_restaurant_inventory"):])
ml=r('20261214215720_restaurant_market_lists.sql')
print(ml[:ml.index("CREATE FUNCTION public.validate_restaurant_market_list")])
pilot=r('20261216175614_itudoo_ai_pilot_readonly.sql')
print(pilot)
for x in ['20261216184402_itudoo_ai_stock_actions.sql','20261216194725_itudoo_ai_pilot_daily_allowances.sql','20261216195205_itudoo_ai_pilot_owner_daily_limit_opt_out.sql','20261216221518_itudoo_ai_stock_batches.sql','20261216221521_itudoo_ai_monthly_budget.sql','20261216221606_itudoo_ai_market_drafts.sql',
          '20261216230031_itudoo_ai_stock_receipts_read_only.sql','20261216231141_itudoo_ai_market_safe_catalog_aliases.sql','20261217004813_itudoo_ai_market_conversation.sql','20261217214153_itudoo_ai_market_read_only_suggestion.sql']:
 print(r(x))

# No cron extension in plain Postgres. Store the actual commands so that the
# HTTP test can run the maintenance job explicitly in the disposable DB.
print('''
CREATE SCHEMA cron;
CREATE TABLE cron.jobs(name text PRIMARY KEY, command text);
CREATE FUNCTION cron.schedule(text,text,text) RETURNS void LANGUAGE sql AS $$ INSERT INTO cron.jobs VALUES($1,$3) $$;
CREATE TABLE public.restaurant_employees(id uuid PRIMARY KEY);
CREATE TABLE public.restaurant_payroll_payments(id uuid PRIMARY KEY);
''')
for prefix in ['20261207144329','20261207145039','20261207145908','20261207200455',
               '20261207200908','20261207201645','20261208060000','20261208070000',
               '20261216180631','20261217214147','20261217214200','20261217214209',
               '20261217214140','20261217214144','20261217214151','20261217214202','20261217214204',
               '20261218030900','20261218031000']:
 print(next(root.glob(prefix+'*.sql')).read_text())
