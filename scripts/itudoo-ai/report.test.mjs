const { PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite');
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
const b='11111111-1111-1111-1111-111111111111';
const other='22222222-2222-2222-2222-222222222222';
const e='33333333-3333-3333-3333-333333333333';
await db.exec(`
CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.is_business_owner(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT $1=auth.uid() $$;
CREATE FUNCTION public.restaurant_business_day(timestamptz) RETURNS date LANGUAGE sql AS $$ SELECT ($1-interval '8 hours')::date $$;
CREATE FUNCTION public.restaurant_business_day_start(date) RETURNS timestamptz LANGUAGE sql AS $$ SELECT $1::timestamptz+interval '8 hours' $$;
CREATE FUNCTION public.get_restaurant_pos_sales_window(uuid,timestamptz,timestamptz) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN $2<'2026-12-05T08:00Z' THEN '{"rows":[]}' ELSE
  '{"rows":[{"origin":"manual","sold_at":"2026-12-05T10:00:00Z","employee_id":"${e}","order_count":3,"amount":12000}],"credit":{"sold":4000,"received":1000}}' END::jsonb $$;
CREATE FUNCTION public.get_restaurant_finance_period(uuid,date,date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN $2='2026-12-05' THEN
  '{"sales":12000,"sales_count":3,"known_cost":5000,"unresolved":0,"operating":2500,"payroll_paid":1000,"commissions":0,"result":3500}'
  ELSE '{"sales":12000,"sales_count":3,"known_cost":5000,"unresolved":1,"result":null}' END::jsonb $$;
CREATE FUNCTION public.get_restaurant_cashier_day(uuid,date) RETURNS TABLE(cash numeric,orange numeric,expected_cash numeric,expected_orange numeric,counted_cash numeric,counted_orange numeric)
  LANGUAGE sql AS $$ SELECT 2500::numeric,1000::numeric,2500::numeric,1000::numeric,2400::numeric,1000::numeric $$;
CREATE TABLE public.restaurant_products(id uuid,business_id uuid,name text,kind text,unit text,average_unit_cost numeric,track_inventory bool,inventory_qty numeric,menu_item_id uuid);
CREATE TABLE public.menu_items(id uuid,business_id uuid,name text,track_stock bool,stock_qty numeric);
CREATE TABLE public.restaurant_inventory_movements(business_id uuid,product_id uuid,delta numeric,recorded_at timestamptz);
CREATE TABLE public.restaurant_expenses(business_id uuid,spent_on date,kind text,category text,amount numeric,payment_method text);
CREATE TABLE public.restaurant_purchases(business_id uuid,purchased_on date,supplier_id uuid,supplier_name text,total numeric,paid_amount numeric,lines jsonb,historical_description text);
CREATE TABLE public.restaurant_supplier_payments(business_id uuid,recorded_at timestamptz,payment_amount numeric);
CREATE TABLE public.restaurant_customer_credit(business_id uuid,total numeric,paid_amount numeric,due_on date,recorded_at timestamptz,historical_on date);
CREATE TABLE public.restaurant_customer_credit_payments(business_id uuid,amount numeric,recorded_at timestamptz);
CREATE TABLE public.restaurant_employees(id uuid,business_id uuid);
CREATE TABLE public.restaurant_payroll_months(employee_id uuid,month date,amount numeric);
CREATE TABLE public.restaurant_payroll_payments(employee_id uuid,month date,paid_on date,amount numeric);
INSERT INTO public.restaurant_expenses VALUES ('${b}','2026-12-05','operational','kitchen',2500,'cash'),('${b}','2026-12-05','withdrawal',NULL,700,'cash');
INSERT INTO public.restaurant_purchases VALUES
 ('${b}','2026-12-05','${e}','Fornecedor',6000,2000,'[{"product_id":"agua","name":"Água","category":"kitchen","unit":"un","quantity":6,"subtotal":6000}]',NULL),
 ('${b}','2026-12-05','${e}','Fornecedor',8000,0,'[]','Saldo anterior');
INSERT INTO public.restaurant_supplier_payments VALUES ('${b}','2026-12-05T10:00Z',2000);
INSERT INTO public.restaurant_customer_credit VALUES ('${b}',4000,1000,'2026-12-04','2026-12-05T10:00Z',NULL),('${b}',2000,0,NULL,'2026-12-05T10:00Z','2026-11-01');
INSERT INTO public.restaurant_customer_credit_payments VALUES ('${b}',1000,'2026-12-05T11:00Z');
INSERT INTO public.restaurant_employees VALUES ('${e}','${b}');
INSERT INTO public.restaurant_payroll_months VALUES ('${e}','2026-12-01',4000);
INSERT INTO public.restaurant_payroll_payments VALUES ('${e}','2026-12-01','2026-12-05',1000);
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
`);
for(const file of ['20261207144329_itudoo_ai_sales_summary','20261207145039_itudoo_ai_expenses_summary','20261207145908_itudoo_ai_stock_summary','20261207200455_itudoo_ai_commercial_reports']){
 await db.exec(readFileSync('supabase/migrations/'+file+'.sql','utf8'));
}
await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='${b}'`);
const get=async(fn,start='2026-12-05',id=b)=>(await db.query(`select public.itudoo_ai_${fn}($1,$2,'2026-12-05') as output`,[id,start])).rows[0].output;
const report=await get('business_report');
assert.equal(report.sales.recorded_sales,12000);
assert.equal(report.previous_sales.recorded_sales,0);
assert.deepEqual(report.sales_breakdown.daily,[{day:"2026-12-05",orders:3,revenue:12000}]);
assert.deepEqual(report.sales_breakdown.hourly,[{hour:10,orders:3,revenue:12000}]);
assert.equal(report.expenses.operational_expenses,2500);
assert.equal(report.suppliers.purchases_total,6000);
assert.equal(report.suppliers.payments_in_period,2000);
assert.equal(report.suppliers.current_outstanding,12000);
assert.equal(report.suppliers.most_purchased_products[0].average_unit_cost,1000);
assert.equal(report.customer_debt.credit_sales,4000);
assert.equal(report.customer_debt.current_outstanding,5000);
assert.equal(report.customer_debt.current_overdue,3000);
assert.equal(report.employees.pending_registered_payroll,3000);
assert.equal(report.employees.attributed_orders,3);
assert.equal(report.cash.cash_difference,-100);
assert.equal(report.cash.business_withdrawals,700);
assert.equal(report.profit.gross_profit,7000);
assert.equal(report.profit.estimated_operating_result,3500);
assert.equal((await get('profit_summary','2026-12-04')).gross_profit,null);
await assert.rejects(get('business_report','2026-12-05',other),{code:'42501'});
await assert.rejects(get('business_report','2026-10-05'),{code:'22023'});
await db.exec('SET ROLE anon');
await assert.rejects(get('business_report'),{code:'42501'});
await db.close();
console.log('Commercial report: periods, balances, cash scope, profitability, security and the consolidated report approved.');
