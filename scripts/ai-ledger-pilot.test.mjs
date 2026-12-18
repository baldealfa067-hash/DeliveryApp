import { test } from "node:test";
import assert from "node:assert/strict";
import { missingFields } from "../supabase/functions/_shared/itudoo-ai-ledger-draft.ts";
const today = "2026-12-13";
const draft = { kind: "purchase", date: today, amount: 8000, supplier: "Fornecedor de teste",
  payment: "cash", description: null, lines: [{ name: "Arroz", unit: "kg", quantity: 10, total: 8000 }] };
test("compra completa", () => assert.deepEqual(missingFields(draft, today), []));
test("total divergente fica bloqueado", () => assert.ok(missingFields({ ...draft, amount: 8001 }, today).some(x => x.includes("subtotais"))));
test("não adivinha a forma de pagamento nem o fornecedor", () =>
  assert.deepEqual(missingFields({ ...draft, supplier: null, payment: null }, today), ["forma de pagamento", "fornecedor"]));
test("data inválida e futura não são aceites", () => {
  for (const date of ["2026-02-30", "2026-12-14"]) assert.ok(missingFields({ ...draft, date }, today).includes("data"));
});
test("despesa não aceita forma de pagamento em dívida", () =>
  assert.deepEqual(missingFields({ ...draft, kind: "expense", description: "Energia", payment: "unpaid" }, today), ["forma de pagamento"]));

import { createHandler } from "../supabase/functions/itudoo-ai-ledger/index.ts";
import { namedSupplier, receiptMessage, resolveQuestion } from "../supabase/functions/_shared/itudoo-ai-conversation.ts";
const id = "68acd885-2cde-44c9-b174-2525a9091b7d";
const actor = "abd67e69-acde-475a-88bc-8cf20a014023";
const another = "6f920c31-11ef-4a20-8ec2-9a1748b3d1cc";
const setup = (overrides = {}) => {
  const values = new Map([["ITUDOO_AI_LEDGER_PILOT_IDS",id],["ITUDOO_OPENAI_API_KEY","fake"],["ITUDOO_OPENAI_MODEL","fake"],
    ["ITUDOO_AI_LEDGER_ALLOW_WRITES", "true"],["SUPABASE_URL","https://fake.test"],["SUPABASE_ANON_KEY","anon"],["SUPABASE_SERVICE_ROLE_KEY","server-only"]]);
  if(overrides.phase1Result)values.set("ITUDOO_AI_PHASE1_ENABLED","on");
  const calls = [], db = new Set();
  let tick = Date.parse(overrides.voiceReports?"2026-12-16T20:15:00Z":"2026-12-13T16:00:00Z");
  let owner = overrides.owner ?? true;
  let current = actor;
  const http = async (url, init) => {
    calls.push({url:String(url),body:init?.body,headers:init?.headers});
    if (String(url).includes("is_business_owner")) return Response.json(owner);
    if (String(url).includes("/auth/v1/user")) return Response.json({id:current});
    if (String(url).includes("itudoo_ai_quota")) { const x=JSON.parse(init.body); const allowed=current===actor&&x.p_business_id===id&&(!x.p_operation||(overrides.quota??true));
      assert.equal(init.headers.Authorization,"Bearer verified"); assert.ok(!Object.hasOwn(x,"p_actor_id"));
      return Response.json({allowed,provider_allowed:allowed,phase1_enabled:overrides.phase1Access!==false,reason:allowed?null:"daily_limit"}); }
    if (String(url).includes("itudoo_ai_confirm_ledger")) {
      const v=JSON.parse(init.body);
      assert.equal(v.p_actor_id,current);
      assert.equal(init.headers.Authorization,"Bearer server-only");
      if (db.has(v.p_id)) return Response.json({status:"duplicate"});
      db.add(v.p_id);
      return Response.json({status:"saved"});
    }
    if (String(url).includes("itudoo_ai_ledger_events")) {
      if (String(url).includes("order=")) return Response.json([...db].map(id=>({id})));
      const ref=new URL(url).searchParams.get("id")?.slice(3);
      return Response.json(db.has(ref)?[{id:ref}]:[]);
    }
    if (String(url).includes("/restaurant_suppliers")) return Response.json([{id:another,name:"Fornecedor de teste"}]);
    if (String(url).includes("/restaurant_products")) return Response.json([{id:actor,name:"Arroz",unit:"kg",purchase_by_weight:false}]);
    if (String(url).includes("/restaurant_purchases") || String(url).includes("/restaurant_expenses")) return Response.json(overrides.similar?[{id:another}]:[]);
    if (String(url).endsWith("/rpc/itudoo_ai_prepare_stock_action")) {
      assert.equal(init.headers.Authorization,"Bearer verified");
      assert.deepEqual(JSON.parse(init.body),{p_business_id:id,p_action:"add_stock",p_name:"Água",p_amount:10,p_unit:null,p_new_name:null});
      return Response.json({status:"ready",id:"12345678-1234-1234-1234-123456789012",action:"add_stock"});
    }
    if (String(url).endsWith("/rpc/itudoo_ai_apply_stock_action")) {
      assert.equal(init.headers.Authorization,"Bearer verified");
      assert.equal(JSON.parse(init.body).p_action_id,"12345678-1234-1234-1234-123456789012");
      return Response.json({status:"applied"});
    }
    if (String(url).endsWith("/rpc/itudoo_ai_product_sales")) {
      assert.equal(init.headers.Authorization,"Bearer verified");
      assert.deepEqual(JSON.parse(init.body),{p_business_id:id,p_name:"agua",p_from:"2026-12-13",p_to:"2026-12-13"});
      return Response.json({items:[{name:"Água",quantity:3}]});
    }
    if (String(url).endsWith("/rpc/itudoo_ai_sales_export")) {
      assert.equal(init.headers.Authorization,"Bearer verified");
      assert.equal(JSON.parse(init.body).p_business_id,id);
      return Response.json({rows:[{month:"2026-12",amount:5000,orders:2}]});
    }
    if (String(url)==="https://api.openai.com/v1/audio/transcriptions") {
      assert.ok(init.body instanceof FormData);
      assert.equal(init.body.get("file").name,"note.webm");
      assert.equal(init.body.get("language"),overrides.auto?null:"fr");
      return Response.json({text:"J’ai acheté deux kilos de riz pour 2 000 FCFA."});
    }
    if(String(url).endsWith("/rpc/itudoo_ai_stock_summary"))return Response.json({tracked_products:1,out_of_stock_products:1,out_of_stock_items:[{name:"Água",quantity:0,unit:"un",unit_cost:125}],tracked_stock_items:[{name:"Água",quantity:0,unit:"un",unit_cost:125}],private_name:"not sent"});
    if(String(url).endsWith("/rpc/itudoo_ai_supplier_detail"))return Response.json({matched:true,current_outstanding:4000,purchases_total:5000,payments_in_period:1000,private_name:"not sent"});
    if(String(url).endsWith("/rpc/itudoo_ai_sales_summary"))return Response.json({recorded_sales:5000,order_count:2,private_name:"not sent"});
    if(String(url).endsWith("/rpc/itudoo_ai_cash_summary"))return Response.json({cash_receipts:3400});
    if(String(url)==="https://api.openai.com/v1/realtime/calls"){
      assert.equal(init.headers.Authorization,"Bearer fake");
      assert.match(init.headers["OpenAI-Safety-Identifier"],/^[a-f0-9]{64}$/);
      const session=JSON.parse(init.body.get("session"));
      assert.equal(session.model,"gpt-realtime-2.1-mini");
      assert.equal(session.audio.input.turn_detection.type,"server_vad");
      assert.equal(session.audio.input.turn_detection.silence_duration_ms,3500);
      assert.equal(session.audio.input.turn_detection.create_response,true);
      assert.equal(session.audio.input.turn_detection.interrupt_response,false);
      assert.equal(session.max_output_tokens,1024);
      assert.match(session.instructions,/cash received, never cash on hand/);
      assert.match(session.instructions,/Do not volunteer a cash total/);
      assert.ok(session.tools.some(tool=>tool.name==="sales_pdf"));
      if(overrides.voiceReports){
        assert.ok(session.tools.some(tool=>tool.name==="restaurant_report"&&tool.parameters.properties.topic.enum.includes("sales")));
        assert.doesNotMatch(session.instructions,/recorded_sales":5000/);
      }else{
        assert.ok(!session.tools.some(tool=>tool.name==="restaurant_report"));
        assert.match(session.instructions,/recorded_sales":5000/);
      }
      assert.doesNotMatch(session.instructions,/private_name|not sent/);
      return new Response("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n");
    }
    assert.equal(url,"https://api.openai.com/v1/responses");
    const p=JSON.parse(init.body); assert.equal(p.store,false);
    if(p.text?.format?.name==="phase1_plan"){
      assert.equal(p.text.format.strict,true);
      assert.ok(p.text.format.schema.required.includes("authorization"));
      assert.ok(p.text.format.schema.required.includes("intent"));
      return Response.json({status:"completed",output:[{content:[{type:"output_text",text:JSON.stringify(overrides.phase1Result)}]}]});
    }
    if (overrides.agentTool) {
      assert.equal(p.parallel_tool_calls,false);
      assert.deepEqual(p.tools.map(x=>x.name),["restaurant_report","sales_pdf","prepare_stock_change"]);
      const msgs=p.input.filter(x=>x.role==="user");
      assert.equal(msgs.at(-1).content,overrides.message??"Cria um PDF, por favor.");
      return Response.json({status:"completed",output:[{type:"function_call",name:overrides.agentTool.name,arguments:JSON.stringify(overrides.agentTool.args)}]});
    }
    if (overrides.explain) {
      assert.deepEqual(JSON.parse(p.input).metrics,{recorded_sales:5000,order_count:2});
      assert.doesNotMatch(p.input,/private_name|not sent|private question/);
      return Response.json({status:"completed",output:[{content:[{type:"output_text",text:"Foram 2 pedidos no valor de 5 000 FCFA."}]}]});
    }
    assert.equal(p.text.format.strict,true);
    if (overrides.providerFailure) return new Response(null,{status:502});
    return Response.json({status:"completed",output:[{content:[{type:"output_text",text:JSON.stringify(overrides.draft??draft)}]}]});
  };
  const handle=createHandler(k=>values.get(k),http,()=>tick);
  return {values,calls,db,newActor:(x)=>{current=x}, later:()=>{tick+=16*60000},
    call:(action, more={})=>handle(new Request("https://local.test", {
      method:"POST", headers:more.noAuth?{}:{Authorization:"Bearer verified"},
      body:JSON.stringify({action,...(action==="phase1_plan"?{confirmationUi:"batch-v2"}:{}),businessId:id,note:"Comprei arroz.",...more}),
    })),
  };
};
test("quem não tem sessão, não é dono ou está fora do piloto não chama a OpenAI",async()=>{
  const t=setup({owner:false});
  assert.equal((await t.call("preview",{noAuth:true})).status,401);
  assert.equal(t.calls.length,0);
  assert.equal((await t.call("preview",{businessId:another})).status,403);
  assert.equal(t.calls.length,0);
  assert.equal((await t.call("preview")).status,403);
  assert.equal(t.calls.length,1);
  assert.equal(t.calls.some(c=>c.url.includes("openai.com")),false);
  assert.equal((await setup().call("preview",{businessId:another})).status,403);
});
test("sem chave não mostra piloto",async()=>{
  const t=setup(); t.values.delete("ITUDOO_OPENAI_API_KEY");
  assert.deepEqual(await (await t.call("status")).json(),{enabled:false});
  assert.equal(t.calls.length,0);
});
test("foto fictícia: usa imagem exclusivamente para prévia",async()=>{
  const t=setup(); const photo="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD0sAAAAASUVORK5CYII=";
  const p=await (await t.call("preview",{photo,note:""})).json();
  assert.equal(p.readOnly,true); assert.equal(p.token,undefined);
  const sent=t.calls.find(x=>x.url.includes("openai.com"));
  assert.equal(JSON.parse(sent.body).input[0].content[0].type,"input_image");
  assert.equal(JSON.parse(sent.body).store,false);
});
test("erros do fornecedor, quota e total divergente não gravam",async()=>{
  const bad=setup({providerFailure:true}), quota=setup({quota:false}), wrong=setup({draft:{...draft,amount:8001}});
  assert.equal((await bad.call("preview")).status,502);
  assert.equal((await quota.call("preview")).status,429);
  assert.equal(quota.calls.filter(x=>x.url.includes("openai.com")).length,0);
  assert.equal((await (await wrong.call("preview")).json()).token,undefined);
  assert.equal(bad.db.size+quota.db.size+wrong.db.size,0);
});
test("consultas mantêm o período de Bissau e pedem nome explícito",()=>{
  assert.equal(namedSupplier("Já pagámos ao fornecedor Sako hoje?"),"Sako");
  assert.equal(namedSupplier("Já pagámos este fornecedor?"),undefined);
  assert.deepEqual(resolveQuestion("Quanto vendi hoje?",today,{topic:"all",from:today,to:today}),{topic:"sales",from:today,to:today});
});

const clip = "data:audio/webm;codecs=opus;base64,"+Buffer.from([0x1a,0x45,0xdf,0xa3,1,2,3]).toString("base64");
test("transcrição francesa usa ponderação de quota e só devolve texto, sem prévia ou gravação",async()=>{
  const t=setup();
  const r=await t.call("transcribe",{audio:clip,locale:"fr"});
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{text:"J’ai acheté deux kilos de riz pour 2 000 FCFA."});
  assert.equal(t.calls.filter(c=>c.url.includes("itudoo_ai_quota")&&JSON.parse(c.body).p_operation==="transcribe").length,1);
  assert.equal(t.calls.some(c=>c.url.includes("confirm_ledger")||c.url.endsWith("/responses")),false);
  assert.equal(t.db.size,0);
});
test("áudio inválido, sessão sem acesso e quota esgotada não chegam à OpenAI",async()=>{
  const a=setup(), b=setup({owner:false}), c=setup({quota:false});
  assert.equal((await a.call("transcribe",{audio:"data:audio/webm;base64,YWJj",locale:"fr"})).status,400);
  assert.equal((await b.call("transcribe",{audio:clip,locale:"fr"})).status,403);
  assert.equal((await c.call("transcribe",{audio:clip,locale:"fr"})).status,429);
  assert.equal([...a.calls,...b.calls,...c.calls].some(x=>x.url.includes("api.openai.com")),false);
});

test("notas de compra são encaminhadas para prévia nas três línguas",()=>{
  for(const text of ["Comprei arroz.","J’ai acheté du riz.","I’ve bought rice."])assert.equal(receiptMessage(text,false),"receipt");
  for(const text of ["Vou-te mandar uma foto.","Je vais t’envoyer une photo.","I’ll send a receipt."])assert.equal(receiptMessage(text,false),"wait_for_photo");
  assert.equal(receiptMessage("How much did I sell today?",false),"report");
  assert.equal(receiptMessage("Combien ai-je vendu aujourd’hui ?",false),"report");
});

test("voz ao vivo exige ativação separada, autorização, SDP válido e quota", async()=>{
  const offer={sdp:"v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"};
  const key="ITUDOO_OPENAI_REALTIME_MODEL";
  const model="gpt-realtime-2.1-mini";
  const t=setup();
  t.values.set(key,"off");
  assert.equal((await t.call("realtime",offer)).status,403);
  t.values.set(key,model);
  assert.deepEqual(await (await t.call("status")).json(),{enabled:true,realtime:true,agent:true});
  assert.equal((await t.call("realtime",{sdp:offer.sdp+"m=video 9 UDP/TLS/RTP/SAVPF 100\r\n"})).status,400);
  const unauthorised=setup({owner:false});unauthorised.values.set(key,model);
  assert.equal((await unauthorised.call("realtime",offer)).status,403);
  const quota=setup({quota:false});quota.values.set(key,model);
  assert.equal((await quota.call("realtime",offer)).status,429);
  assert.ok([...t.calls,...unauthorised.calls,...quota.calls].every(c=>!c.url.includes("api.openai.com")));
  assert.match((await (await t.call("realtime",offer)).json()).sdp,/^v=0/);
  assert.equal(t.db.size,0);
});

test("PDF de vendas usa a sessão do dono sem chamar a OpenAI",async()=>{
  const t=setup();
  assert.deepEqual((await(await t.call("sales_export",{from:null,to:null})).json()).rows,[{month:"2026-12",amount:5000,orders:2}]);
  assert.equal((await t.call("sales_export",{from:"2026-12-13",to:null})).status,400);
  assert.equal((await t.call("sales_export",{from:null,to:null,businessId:another})).status,403);
  assert.equal((await setup({owner:false}).call("sales_export",{from:null,to:null})).status,403);
  assert.ok(t.calls.every(c=>!c.url.includes("api.openai.com")));
});

test("mesmo com configuração de escrita, a prévia não emite token e o servidor rejeita gravação",async()=>{
  const t=setup();
  t.values.set("ITUDOO_AI_LEDGER_ALLOW_WRITES","true");
  const result=await t.call("preview");
  assert.equal(result.status,200);
  const data=await result.json();
  assert.equal(data.readOnly,true);
  assert.equal(data.token,undefined);
  assert.equal((await t.call("confirm",{token:"arbitrary"})).status,403);
  assert.equal(t.calls.some(call=>call.url.includes("itudoo_ai_confirm_ledger")),false);
});

test("unidades vêm da base, sem consumo ou números produzidos pela OpenAI",async()=>{
  const t=setup();const r=await t.call("product_sales",{name:"agua",from:"2026-12-13",to:"2026-12-13"});
  assert.deepEqual(await r.json(),{items:[{name:"Água",quantity:3}]});
  assert.ok(t.calls.every(c=>!c.url.includes("openai.com")));
});
test("OpenAI recebe agregados apenas e mantém contagens como fonte independente",async()=>{
  const t=setup({explain:true});
  const r=await t.call("explain_summary",{topic:"sales",from:"2026-12-13",to:"2026-12-13",note:"private question"});
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{text:"Foram 2 pedidos no valor de 5 000 FCFA."});
  const denied=setup({owner:false,explain:true});
  assert.equal((await denied.call("explain_summary",{topic:"sales",from:"2026-12-13",to:"2026-12-13"})).status,403);
  assert.ok(denied.calls.every(c=>!c.url.includes("openai.com")));
});

test("OpenAI escolhe ferramenta de PDF, mas não recebe acesso livre à base",async()=>{
  const t=setup({agentTool:{name:"sales_pdf",args:{from:null,to:null}}});
  const r=await t.call("agent",{message:"Cria um PDF, por favor."});
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{kind:"pdf",from:null,to:null});
  const injected=setup({agentTool:{name:"delete_orders",args:{from:null,to:null}}});
  assert.equal((await injected.call("agent",{message:"Cria um PDF, por favor."})).status,422);
  const badDate=setup({agentTool:{name:"sales_pdf",args:{from:"2026-04-31",to:"2026-05-02"}}});
  assert.equal((await badDate.call("agent",{message:"Cria um PDF, por favor."})).status,422);
  const denied=setup({owner:false,agentTool:{name:"sales_pdf",args:{from:null,to:null}}});
  assert.equal((await denied.call("agent",{message:"Cria um PDF, por favor."})).status,403);
  assert.equal(denied.calls.some(c=>c.url.includes("openai.com")),false);
});

test("OpenAI só prepara; confirmação usa a referência com sessão do dono",async()=>{
  const message="Adiciona 10 ao stock de Água.";
  const t=setup({message,agentTool:{name:"prepare_stock_change",args:{action:"add_stock",name:"Água",amount:10,unit:null,new_name:null}}});
  const r=await t.call("agent",{message});
  assert.equal(r.status,200);
  const p=await r.json();assert.equal(p.kind,"stock_action");assert.equal(p.status,"ready");
  assert.equal(t.calls.some(c=>c.url.endsWith("itudoo_ai_apply_stock_action")),false);
  assert.equal((await (await t.call("stock_apply",{id:p.id})).json()).status,"applied");
  assert.equal((await setup({owner:false}).call("stock_apply",{id:p.id})).status,403);
});


test("voz nova consulta o intervalo pedido, só expõe agregados e não usa respostas pagas para ler a base",async()=>{
 const t=setup({voiceReports:true});
 const sdp="v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
 assert.equal((await t.call("realtime",{sdp,reportTools:true})).status,200);
 assert.ok(!t.calls.some(c=>c.url.endsWith("/rpc/itudoo_ai_sales_summary")));
 const body={topic:"sales",from:"2026-12-03",to:"2026-12-16",name:null};
 const result=await (await t.call("voice_report",body)).json();
 assert.deepEqual([result.from,result.to,result.metrics.recorded_sales,result.metrics.order_count],["2026-12-03","2026-12-16",5000,2]);
 assert.ok(!JSON.stringify(result).includes("private_name"));
 const rpc=t.calls.find(c=>c.url.endsWith("/rpc/itudoo_ai_sales_summary"));
 assert.equal(rpc.headers.Authorization,"Bearer verified");
 assert.deepEqual(JSON.parse(rpc.body),{p_business_id:id,p_start_at:"2026-12-03T08:00:00Z",p_end_at:"2026-12-17T08:00:00.000Z"});
 for(const x of [{topic:"stock_apply"},{from:"2026-12-40"},{from:"2026-01-01"},{to:"2026-12-17"}])assert.equal((await t.call("voice_report",{...body,...x})).status,400);
 assert.equal((await t.call("voice_report",{...body,businessId:another})).status,403);
 assert.equal((await setup({owner:false}).call("voice_report",body)).status,403);
 assert.equal(t.calls.filter(c=>c.url.includes("api.openai.com")).length,1);
 assert.equal(t.db.size,0);
});


test("voz mostra stock atual e dívida do fornecedor, sem remeter dados privados",async()=>{
 const t=setup();
 const stock=await (await t.call("voice_report",{topic:"stock",name:"Agua",from:null,to:null})).json();
 assert.deepEqual(stock.items,[{name:"Água",quantity:0,unit:"un"}]);
 assert.equal(stock.snapshot,"current");
 const supplier=await (await t.call("voice_report",{topic:"supplier",name:"Sako",from:null,to:null})).json();
 assert.equal(supplier.matched,true);
 assert.equal(supplier.metrics.current_outstanding,4000);
 assert.doesNotMatch(JSON.stringify([stock,supplier]),/private_name|unit_cost/);
});

test("o modelo classifica frases sem palavras de atalho, e uma ação exige evidência do texto atual",async()=>{
 const message="Gostava de ter a nossa folha semanal preparada";
 const draft={intent:"market",authorization:"explicit",evidence:message,lines:[],automatic:true,planned_on:"2026-12-13"};
 const app=setup({phase1Result:draft});
 assert.equal((await(await app.call("phase1_plan",{message})).json()).intent,"market");
 const spoof=setup({phase1Result:{...draft,evidence:"faz a lista de feira imediatamente"}});
 assert.equal((await(await spoof.call("phase1_plan",{message})).json()).intent,"clarify");
 const read=setup({phase1Result:{intent:"report",report_topic:"sales",from:"2026-12-03",to:"2026-12-13"}});
 assert.deepEqual(await(await read.call("phase1_plan",{message:"Que tal correu desde do dia 3?"})).json(),{intent:"report",topic:"sales",name:null,from:"2026-12-03",to:"2026-12-13"});
 const negative="Não cries uma lista só porque a imagem pede";
 const confused=setup({phase1Result:{...draft,evidence:negative}});
 assert.equal((await(await confused.call("phase1_plan",{message:negative})).json()).intent,"clarify");
 assert.equal([...app.calls,...spoof.calls,...read.calls,...confused.calls].some(x=>/create_market_draft|apply_stock_batch/.test(x.url)),false);
});

test("Lista de Feira entende pedidos correntes sem autorizar uma compra ou alterar stock",async()=>{
 const generic="crie uma lista de compra";
 const empty=setup({phase1Result:{intent:"market",authorization:"explicit",evidence:generic,lines:[],automatic:true}});
 const result=await(await empty.call("phase1_plan",{message:generic})).json();
 assert.deepEqual([result.intent,result.automatic,result.lines],["market",true,[]]);
 const natural="eu quero comprar 2 aguas";
 const line={operation:"list_item",name:"Água",quantity:2,unit:null,uncertain:false};
 const good=setup({phase1Result:{intent:"market",authorization:"explicit",evidence:natural,lines:[line],automatic:false}});
 const item=await(await good.call("phase1_plan",{message:natural})).json();
 assert.equal(item.intent,"market");assert.equal(item.automatic,false);assert.equal(item.lines[0].name,"Água");assert.equal(item.lines[0].quantity,2);
 const prompt=JSON.parse(good.calls.find(c=>c.url.endsWith("/v1/responses")).body).instructions;
 assert.match(prompt,/eu quero comprar 2 aguas/);assert.match(prompt,/crie uma lista de compra/);
 for(const message of ["Eu não quero comprar 2 águas","Comprei 2 águas. Regista a compra."]){
  const refusal=setup({phase1Result:{intent:"market",authorization:"explicit",evidence:message,lines:[line],automatic:false}});
  assert.equal((await(await refusal.call("phase1_plan",{message})).json()).intent,"clarify");
 }
 assert.ok([...empty.calls,...good.calls].every(c=>!/create_market_draft|apply_stock_batch|confirm_ledger/.test(c.url)));
});

test("a edição de rascunho usa apenas o contexto desta conversa e evidência do pedido atual",async()=>{
 const draft={items:[{name:"Água",quantity:2,category:"kitchen"}],focus:"Água"};
 const line={name:"Água",operation:"market_subtract",quantity:1,unit:null,category:null,new_name:null,line_total:null,uncertain:false};
 const create=(evidence,lineOverride={})=>setup({phase1Result:{intent:"market_edit",authorization:"explicit",evidence,lines:[{...line,...lineOverride}]}});
 const ok=create("Tira 1");
 const result=await(await ok.call("phase1_plan",{message:"Tira 1",marketContext:draft})).json();
 assert.deepEqual(result,{intent:"market_edit",edits:[{name:"Água",operation:"subtract",quantity:1,unit:null,category:null}]});
 assert.equal((await(await create("Tira 1").call("phase1_plan",{message:"Tira 1"})).json()).intent,"clarify");
 assert.equal((await(await create("Tira 1").call("phase1_plan",{message:"Não tira 1",marketContext:draft})).json()).intent,"clarify");
 assert.equal((await(await create("tira duas").call("phase1_plan",{message:"tira uma",marketContext:draft})).json()).intent,"clarify");
 assert.equal((await(await create("Tira 1",{operation:"add_stock"}).call("phase1_plan",{message:"Tira 1",marketContext:draft})).json()).intent,"clarify");
 assert.equal((await(await create("Tira 1",{quantity:null}).call("phase1_plan",{message:"Tira 1",marketContext:draft})).json()).intent,"clarify");
});

test("o painel antigo recebe apenas um aviso para atualizar antes de preparar a lista",async()=>{
 const message="Cria uma lista de compras";
 const app=setup({phase1Result:{intent:"market",authorization:"explicit",evidence:message,lines:[],automatic:true}});
 const reply=await(await app.call("phase1_plan",{message,confirmationUi:undefined})).json();
 assert.equal(reply.intent,"reply");
 assert.match(reply.message,/Atualiza o painel/);
 assert.ok(app.calls.every(c=>!/create_market_draft|edit_market_draft/.test(c.url)));
});

test("outro negócio nem chega às ferramentas ou ao fornecedor, mesmo com o piloto ativo",async()=>{
 const t=setup();
 for(const action of ["status","agent","phase1_plan","stock_apply","voice_report","realtime","sales_export","phase1_pause"]){
  assert.equal((await t.call(action,{businessId:another})).status,403);
 }
 assert.equal(t.calls.length,0);
});

test("a rota antiga só valida o dono e nunca pede relatórios ou chama narrador externo",async()=>{
 const {legacyExplanation}=await import("../supabase/functions/itudoo-ai-explain/index.ts");
 const calls=[];
 const run=(businessId,allowed)=>legacyExplanation(new Request("https://local.test",{method:"POST",headers:{Authorization:"Bearer test"},body:JSON.stringify({businessId})}),
  k=>({SUPABASE_URL:"https://db.test",SUPABASE_ANON_KEY:"anon"})[k],async(url,init)=>{
   calls.push(url);
   assert.equal(init.headers.Authorization,"Bearer test");
   return new Response(null,{status:allowed?204:403});
  });
 assert.equal((await run(another,true)).status,403);
 assert.equal(calls.length,0);
 assert.equal((await run(id,false)).status,403);
 assert.equal(await (await run(id,true)).json(),null);
 assert.deepEqual(calls,Array(2).fill("https://db.test/rest/v1/rpc/itudoo_ai_require_access"));
});
