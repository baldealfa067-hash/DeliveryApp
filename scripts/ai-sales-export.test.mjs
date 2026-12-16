import { PGlite } from "@electric-sql/pglite";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
const db=new PGlite();
const own="00000000-0000-0000-0000-000000000001";
const other="00000000-0000-0000-0000-000000000002";
try{
 await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('request.test_uid',true),'')::uuid $$;
  CREATE FUNCTION public.is_business_owner(uuid) RETURNS boolean LANGUAGE sql STABLE AS
    $$ SELECT auth.uid() = $1 $$;
  CREATE TABLE public.fixture(business_id uuid,sold_at timestamptz,amount numeric,order_count bigint);
  INSERT INTO public.fixture VALUES ('${own}','2026-04-30T07:59:59Z',100,1),('${own}','2026-05-01T07:59:59Z',200,2),('${own}','2026-05-01T08:00:00Z',300,3),('${other}','2026-05-01T08:00:00Z',9999,9);
  CREATE FUNCTION public.restaurant_recorded_sales(uuid) RETURNS TABLE(sold_at timestamptz,amount numeric,order_count bigint)
   LANGUAGE sql STABLE AS $$ SELECT sold_at,amount,order_count FROM public.fixture WHERE business_id=$1 $$;
  REVOKE ALL ON FUNCTION public.restaurant_recorded_sales(uuid) FROM PUBLIC,authenticated,anon;
 `);
 const sql=await readFile("supabase/migrations/20261216175614_itudoo_ai_pilot_readonly.sql","utf8");
 await db.exec(sql.slice(sql.indexOf("CREATE FUNCTION public.itudoo_ai_sales_export"),sql.indexOf("CREATE SCHEMA IF NOT EXISTS itudoo_ai_pilot_private")));
 await db.exec(`SET ROLE authenticated; SET request.test_uid = '${own}';`);
 const get=async(id,from,to)=>(await db.query("SELECT public.itudoo_ai_sales_export($1,$2,$3) AS result",[id,from,to])).rows[0].result;
 assert.deepEqual((await get(own,null,null)).rows,[{month:"2026-04",amount:300,orders:3},{month:"2026-05",amount:300,orders:3}]);
 const single=await get(own,"2026-05-01","2026-05-01");
 assert.equal(single.first_day,"2026-05-01");
 assert.deepEqual(single.rows,[{month:"2026-05",amount:300,orders:3}]);
 assert.deepEqual((await get(own,"2026-04-01","2026-04-01")).rows,[]);
 await assert.rejects(get(other,null,null),{code:"42501"});
 await assert.rejects(get(own,null,"2026-05-01"),{code:"22023"});
 await db.exec("RESET ROLE; SET ROLE anon;");
 await assert.rejects(get(own,null,null),{code:"42501"});
 console.log("PDF: histórico, período, fronteira das 08h, dono e isolamento verificados.");
}finally{await db.close()}
