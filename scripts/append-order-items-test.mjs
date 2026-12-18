import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const db = new PGlite();
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const staff=id(1), customer=id(2), business=id(3), product=id(4), akProduct=id(5);
const akHouse="68acd885-2cde-44c9-b174-2525a9091b7d";
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION has_restaurant_permission(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT auth.uid()='${staff}' AND $1 IN ('${business}','${akHouse}') AND $2='orders' $$;
CREATE TABLE auth.users(id uuid, raw_user_meta_data jsonb, phone text, email text);
CREATE TABLE profiles(id uuid,user_id uuid);
CREATE TABLE restaurant_team(business_id uuid,user_id uuid,permissions text[]);
CREATE TABLE orders(id uuid PRIMARY KEY, business_id uuid, source text, consumption_option text,status text,
 payment_method text,payment_status text,payment_proof_url text, customer_id uuid, total numeric,delivery_fee numeric,
 items jsonb,order_number int, updated_at timestamptz,created_at timestamptz DEFAULT now(),
 restaurant_group_id uuid,table_number int,customer_name text,customer_phone text,address text,notes text,
 preparation_time int,bairro text,delivery_code text,voice_note_url text);
CREATE TABLE menu_items(id uuid PRIMARY KEY,business_id uuid,name text,price numeric,is_available bool,
 track_stock bool,stock_qty int,promotion_enabled bool,promotion_percent numeric,promotion_starts_at timestamptz,promotion_ends_at timestamptz);
CREATE TABLE order_items(id uuid DEFAULT gen_random_uuid(),order_id uuid,menu_item_id uuid,name_snapshot text,unit_price_snapshot numeric,qty int,stock_returned_at timestamptz);
CREATE TABLE stock_adjustments(menu_item_id uuid,order_id uuid,delta int,qty_antes int,qty_depois int,motivo text,created_by uuid);
CREATE TABLE order_status_history(id uuid DEFAULT gen_random_uuid(),order_id uuid,status text,note text,created_by uuid,created_at timestamptz DEFAULT now());
CREATE TABLE restaurant_receipt_orders(order_id uuid,receipt_id uuid);
CREATE TABLE restaurant_customer_credit_orders(order_id uuid);
CREATE TABLE deliveries(order_id uuid);
CREATE TABLE fixture_notifications(recipient uuid);
CREATE FUNCTION create_notification(uuid,text,text,text,text,uuid) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.fixture_notifications VALUES($1) $$;
CREATE FUNCTION get_customer_orders(uuid) RETURNS SETOF orders LANGUAGE plpgsql AS $$ BEGIN
 IF auth.uid() IS DISTINCT FROM $1 THEN RAISE EXCEPTION 'Acesso negado'; END IF;
 RETURN QUERY SELECT * FROM public.orders WHERE customer_id=$1; END; $$;
INSERT INTO auth.users(id) VALUES('${staff}'),('${customer}');
INSERT INTO profiles VALUES('${business}','${staff}'),('${akHouse}','${staff}');
INSERT INTO menu_items VALUES('${product}','${business}','Pizza',1000,true,true,100,false,null,null,null),('${akProduct}','${akHouse}','Atiéké Poisson',9500,true,true,100,true,15,null,null);
`);
const root = new URL('../supabase/migrations/', import.meta.url);
await db.exec(await readFile(new URL('20261211171442_round_menu_promotion_prices.sql',root),'utf8'));
await db.exec(await readFile(new URL('20261212191029_extend_append_order_items.sql',root),'utf8'));
await db.exec(await readFile(new URL('20261218220649_ak_house_manual_append_base_price.sql',root),'utf8'));
await db.exec(`
CREATE TABLE restaurant_order_receipts(order_id uuid,business_id uuid,recorded_by uuid,cashier_name text,
 orders jsonb,table_number int,method text,total numeric,received numeric,request_id uuid,payment_reference text,receipt_number int);
CREATE TABLE fixture_ledger(order_id uuid);
CREATE FUNCTION ledger_registar_conclusao(uuid) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.fixture_ledger VALUES($1) $$;
CREATE FUNCTION ledger_reverter_pedido(uuid,text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION update_order_status(uuid,text,text,integer) RETURNS void LANGUAGE sql AS $$ UPDATE public.orders SET status=$2 WHERE id=$1 $$;
ALTER TABLE menu_items ADD COLUMN preparation_station text DEFAULT 'kitchen';
CREATE TABLE restaurant_preparation_order_routes(order_id uuid,menu_item_id uuid,station text);
`);
await db.exec(await readFile(new URL('./fixtures/append-existing-functions.sql',import.meta.url),'utf8'));
await db.exec(`CREATE TRIGGER stock_return AFTER UPDATE OF status ON orders FOR EACH ROW EXECUTE FUNCTION tg_stock_devolve_no_cancelamento();
CREATE TRIGGER ledger_status AFTER UPDATE OF status ON orders FOR EACH ROW EXECUTE FUNCTION tg_ledger_por_estado_do_pedido();`);
const preparation = await readFile(new URL('20261209103526_restaurant_preparation_stations.sql',root),'utf8');
await db.exec(preparation.slice(preparation.indexOf('CREATE FUNCTION public.restaurant_routed_order_items'), preparation.indexOf('CREATE FUNCTION public.restaurant_preparation_items')));
const actor = user => db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
let sequence=20;
async function order(source='manual',mode='para_levar',status='confirmado') {
 const orderId=id(sequence++);
 await db.query(`INSERT INTO orders(id,business_id,source,consumption_option,status,payment_method,payment_status,customer_id,total,delivery_fee,items,order_number)
 VALUES($1,$2,$3,$4,$5,'entrega','pendente',$6,2000,500,$7,346)`,[orderId,business,source,mode,status,customer,JSON.stringify([{menu_item_id:product,name:'Pizza',price:1000,qty:2}])]);
 await db.query("insert into order_items(order_id,menu_item_id,name_snapshot,unit_price_snapshot,qty) values($1,$2,'Pizza',1000,2)",[orderId,product]);
 return orderId;
}
async function append(orderId,{request=id(sequence++),price=1000,total=2000,qty=1,menu=product}={}) {
 return (await db.query('select append_order_items($1,$2::jsonb,$3,$4,$5) result',[orderId,JSON.stringify([{menu_item_id:menu,qty}]),price,total,request])).rows[0].result;
}
await actor(customer);
const online=await order('app','entrega','novo');
const request=id(sequence++);
assert.equal((await append(online,{request})).total,3000);
assert.equal((await append(online,{request})).total,3000);
assert.equal((await db.query('select count(*)::int n from order_items where order_id=$1',[online])).rows[0].n,2);
await assert.rejects(append(online,{request,qty:2,price:2000}),/referência/);
const snapshot=(await db.query('select * from orders where id=$1',[online])).rows[0];
assert.equal(snapshot.order_number,346); assert.equal(snapshot.delivery_fee,'500');
assert.equal(snapshot.items[0].qty,2); assert.equal(snapshot.items[1].qty,1); assert.ok(snapshot.items[1].added_at);
assert.equal((await db.query('select get_customer_orders_with_source($1) rows',[customer])).rows[0].rows[0].source,'app');
await actor(id(999)); await assert.rejects(append(online,{total:3000}),/Acesso negado/);
await assert.rejects(db.query('select get_customer_orders_with_source($1)',[customer]),/Acesso negado/);
await actor(customer); const manual=await order(); await assert.rejects(append(manual),/Acesso negado/);
await actor(staff);
for (const mode of ['para_levar','comer_no_local','entrega']) assert.equal((await append(await order('manual',mode))).total,3000);
for (const status of ['concluido','cancelado','entregue']) await assert.rejects(append(await order('manual','para_levar',status)),/permite/);
const paid=await order(); await db.query("update orders set payment_status='validado' where id=$1",[paid]); await assert.rejects(append(paid),/pago/);
for(const table of ['restaurant_receipt_orders','restaurant_customer_credit_orders','deliveries']) {
 const target=await order(); await db.query(`insert into ${table}(order_id) values($1)`,[target]); await assert.rejects(append(target),/pago/);
}
const foreign=await order(); await db.query('update orders set business_id=$1 where id=$2',[id(999),foreign]); await assert.rejects(append(foreign),/Acesso negado/);
const target=await order(); const stock=Number((await db.query('select stock_qty from menu_items where id=$1',[product])).rows[0].stock_qty);
await assert.rejects(append(target,{price:1}),/preços/);
assert.equal(Number((await db.query('select stock_qty from menu_items where id=$1',[product])).rows[0].stock_qty),stock);
await assert.rejects(append(target,{qty:99,price:99000}),/Stock insuficiente/);
await db.query('update menu_items set promotion_enabled=true,promotion_percent=25 where id=$1',[product]);
assert.equal((await append(target,{price:750})).total,2750);
await db.query('update menu_items set promotion_enabled=false where id=$1',[product]);
await assert.rejects(append(target),/pedido foi alterado/);


// The Ak House POS uses base price without repricing old, already-discounted lines.
await db.query("UPDATE menu_items SET promotion_enabled=true,promotion_percent=15 WHERE id=$1",[akProduct]);
const akOrder=await order("manual","comer_no_local");
await db.query("UPDATE orders SET business_id=$2 WHERE id=$1",[akOrder,akHouse]);
const akStock=async()=>Number((await db.query("SELECT stock_qty FROM menu_items WHERE id=$1",[akProduct])).rows[0].stock_qty);
const priorStock=await akStock();
await assert.rejects(append(akOrder,{menu:akProduct,price:8050}),/preços/);
assert.equal(await akStock(),priorStock);
assert.equal((await append(akOrder,{menu:akProduct,price:9500})).total,11500);
const akLines=(await db.query("SELECT items FROM orders WHERE id=$1",[akOrder])).rows[0].items;
assert.equal(akLines[0].price,1000);
assert.equal(akLines[1].price,9500);
const akOnline=await order("app","entrega","novo");
await db.query("UPDATE orders SET business_id=$2 WHERE id=$1",[akOnline,akHouse]);
await actor(customer);
assert.equal((await append(akOnline,{menu:akProduct,price:8050})).total,10050);
await actor(staff);

// Existing line keys remain stable when another unit of the same product is appended.
const cooking=await order();
const kitchenLines = async () => (await db.query('select * from restaurant_routed_order_items($1,$2,(select items from orders where id=$2))',[business,cooking])).rows;
const originalKey=(await kitchenLines())[0].line_key;
await append(cooking);
const afterLines=await kitchenLines();
assert.equal(afterLines[0].line_key,originalKey);
assert.notEqual(afterLines[1].line_key,originalKey);
assert.equal(afterLines[1].station,'kitchen');
await db.query("update menu_items set preparation_station='bar' where id=$1",[product]);
const bar=await order(); await append(bar);
assert.equal((await db.query('select station from restaurant_routed_order_items($1,$2,(select items from orders where id=$2))',[business,bar])).rows[1].station,'bar');
// Cancellation returns the additional stock once.
const beforeCancel=Number((await db.query('select stock_qty from menu_items where id=$1',[product])).rows[0].stock_qty);
await db.query("update orders set status='cancelado' where id=$1",[cooking]);
await db.query("update orders set status='cancelado' where id=$1",[cooking]);
assert.equal(Number((await db.query('select stock_qty from menu_items where id=$1',[product])).rows[0].stock_qty),beforeCancel+3);
// The real checkout function rejects an outdated dialog and includes all added items.
const first=await order(), second=await order();
await db.query('update orders set restaurant_group_id=$1 where id=any($2::uuid[])',[id(9999),[first,second]]);
const charge = async (ids,total) => (await db.query("select charge_restaurant_cashier_orders($1,$2,$3::uuid[],$4,'cash',$4,null) result",[business,id(sequence++),ids,total])).rows[0].result;
await append(first);
await assert.rejects(charge([first,second],4000),/conta mudou/);
const receipt=await charge([first,second],5000);
assert.equal(receipt.total,5000);
assert.equal(receipt.orders[0].items.length,2);
assert.equal(receipt.orders.reduce((sum,o)=>sum+o.items.reduce((subtotal,i)=>subtotal+i.qty*i.price,0),0),5000);
await assert.rejects(append(first,{total:3000}),/permite|pago/);
assert.equal((await db.query('select count(*)::int n from fixture_ledger')).rows[0].n,2);
const ready=await order('manual','para_levar','pronto'); assert.equal((await append(ready)).total,3000);
await actor(''); await assert.rejects(append(await order()),/Sessão/);
await db.close();
console.log('PASS SQL: customer and cashier modes, ownership, explicit source, payment/credit/delivery locks, historical orders, stock rollback, promotions, idempotency, stale totals, original number and fee, kitchen/bar line identities, cancellation, grouped checkout, stale payment rejection, final receipt and ledger counts.');
