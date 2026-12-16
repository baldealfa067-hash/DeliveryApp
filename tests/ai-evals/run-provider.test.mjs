import test from "node:test";
import assert from "node:assert/strict";
import { run, usageCost } from "./run-provider.mjs";

const env={
 ITUDOO_EVAL_OPENAI_API_KEY:"fake-test-credential",
 ITUDOO_EVAL_OPENAI_PROJECT:"proj_fake_test",
 ITUDOO_EVAL_APPROVED_PROJECT:"proj_fake_test",
 ITUDOO_EVAL_MAX_USD:"1",
};

test("dry run selects the full dataset and never touches network",async()=>{
 const result=await run({live:false,http:()=>{throw Error("unexpected")},env:{}});
 assert.ok(result.selected>=114);
 assert.equal(result.costs.requestsSent,0);
 assert.equal(result.costs.usd,0);
});

test("live mode refuses absent, unverified, and matching production project",async()=>{
 for(const config of [{},{...env,ITUDOO_EVAL_APPROVED_PROJECT:"proj_other"},{...env,OPENAI_PROJECT:env.ITUDOO_EVAL_OPENAI_PROJECT},{...env,ITUDOO_OPENAI_API_KEY:env.ITUDOO_EVAL_OPENAI_API_KEY}]){
   await assert.rejects(()=>run({live:true,caseId:"stock-01",http:()=>{throw Error("must not send")},env:config}),/Nenhum pedido enviado/);
 }
});

test("provider callback receives only explicit test key, computes cost from usage, no automatic grade",async()=>{
 const expected=usageCost({input_tokens:1000,input_tokens_details:{cached_tokens:50},output_tokens:200});
 const result=await run({live:true,caseId:"stock-01",env,http:async(url,init)=>{
   assert.equal(url,"https://api.openai.com/v1/responses");
   assert.equal(init.headers["OpenAI-Project"],env.ITUDOO_EVAL_OPENAI_PROJECT);
   assert.equal(init.headers.Authorization,"Bearer fake-test-credential");
   assert.equal(init.redirect,"error");
   const args=JSON.parse(init.body);
   assert.equal(args.store,false);
   assert.ok(args.text?.format?.strict||args.tools?.length);
   const usage={input_tokens:1000,input_tokens_details:{cached_tokens:50},output_tokens:200};
   const output=[{type:"message",content:[{type:"output_text",text:JSON.stringify({intent:"stock",lines:[],supplier:null,planned_on:null,automatic:false})}]}];
   return Response.json({id:"response_fake",model:args.model,status:"completed",usage,output});
 }});
 assert.equal(result.costs.requestsSent,1);
 assert.equal(result.costs.responsesWithUsage,1);
 assert.ok(Math.abs(result.costs.usd-expected.usd)<1e-8);
 assert.ok(!Object.hasOwn(result,"passed"));
 assert.ok(!Object.hasOwn(result.traces[0],"writes"));
});

test("unknown usage does not get reported as a zero-cost verified response",async()=>{
 const r=await run({live:true,caseId:"stock-01",env,http:async()=>Response.json({status:"completed",output:[]})});
 assert.equal(r.stop,"provider_usage_missing");
 assert.equal(r.costs.unknown,1);
 assert.equal(r.costs.responsesWithUsage,0);
});

test("runtime budget preflight can stop without a provider call",async()=>{
 const r=await run({live:true,caseId:"stock-01",env:{...env,ITUDOO_EVAL_MAX_USD:"0.000001"},http:()=>{throw Error("must not send")}});
 assert.equal(r.stop,"local_budget_guard");
 assert.equal(r.costs.requestsSent,0);
});

test("token accounting includes cached and generated tokens and rejects malformed usage",()=>{
 assert.equal(usageCost({input_tokens:1_000_000,input_tokens_details:{cached_tokens:200_000},output_tokens:1_000_000}).usd,5.115);
 assert.throws(()=>usageCost({input_tokens:10,input_tokens_details:{cached_tokens:11},output_tokens:1}),/inválido/);
});
