const { PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite');
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
const b='11111111-1111-1111-1111-111111111111';
const c='22222222-2222-2222-2222-222222222222';
await db.exec(`
CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.is_business_owner(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT $1=auth.uid() $$;
CREATE TABLE public.restaurant_products(id uuid, business_id uuid,name text,kind text,unit text,average_unit_cost numeric,track_inventory bool,inventory_qty numeric,menu_item_id uuid);
CREATE TABLE public.menu_items(id uuid,business_id uuid,name text,track_stock bool,stock_qty numeric);
CREATE TABLE public.restaurant_inventory_movements(business_id uuid,product_id uuid,delta numeric,recorded_at timestamptz);
ALTER TABLE public.restaurant_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_inventory_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON public.restaurant_products TO authenticated USING (business_id=auth.uid());
CREATE POLICY own ON public.menu_items TO authenticated USING (business_id=auth.uid());
CREATE POLICY own ON public.restaurant_inventory_movements TO authenticated USING (business_id=auth.uid());
GRANT SELECT ON public.restaurant_products,public.menu_items,public.restaurant_inventory_movements TO authenticated;
GRANT USAGE ON SCHEMA auth TO authenticated;
`);
await db.exec(readFileSync('supabase/migrations/20261207145908_itudoo_ai_stock_summary.sql','utf8'));
for(const [name,tracked,inventory,cost,menu,qty,value,source] of [
 ['interno',true,10,500,null,10,5000,'inventory'],
 ['menu',true,20,1000,8,8,8000,'menu'],
 ['esgotado',true,0,500,null,0,0,'inventory'],
 ['sem controlo',false,10,500,null,null,null,null],
 ['sem custo',true,10,null,null,10,null,'inventory'],
]){
 await db.exec('RESET ROLE; TRUNCATE public.restaurant_products,public.menu_items');
 const id='33333333-3333-3333-3333-333333333333';
 if(menu!==null) await db.query('insert into public.menu_items values($1,$2,$3,true,$4)',[id,b,name,menu]);
 await db.query("insert into public.restaurant_products values(gen_random_uuid(),$1,$2,'resale','un',$3,$4,$5,$6)",[b,name,cost,tracked,inventory,menu===null?null:id]);
 await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='${b}'`);
 const {rows:[{stock}]}=await db.query('select public.itudoo_ai_stock_summary($1) as stock',[b]);
 assert.equal(stock.total_products,1,name);
 assert.equal(stock.tracked_stock_items[0]?.quantity??null,qty,name);
 assert.equal(stock.tracked_stock_items[0]?.stock_source??null,source,name);
 assert.equal(stock.known_inventory_value,value,name);
 assert.equal(stock.complete_inventory_value_available,value!==null,name);
}
await assert.rejects(db.query('select public.itudoo_ai_stock_summary($1)',[c]),{code:'42501'});
await db.exec('SET ROLE anon');
await assert.rejects(db.query('select public.itudoo_ai_stock_summary($1)',[b]),{code:'42501'});
await db.close();
console.log('Passo 47: cinco cenários de valorização aprovados; isolamento e acesso anónimo verificados.');
