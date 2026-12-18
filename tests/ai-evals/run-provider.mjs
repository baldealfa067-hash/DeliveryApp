import {AI_BUSINESS_ID} from "../../supabase/functions/_shared/itudoo-ai-scope.ts";
/**
 * Instrument the actual local iTudoo Edge handler against the OpenAI Responses
 * API. Supabase is a fixture, not a deployment. This produces traces and usage,
 * NOT grade.mjs application observations. UI, actual microphone/WebRTC and
 * real JWT/RLS must be run separately. No writes are permitted.
 */
import { createHandler } from "../../supabase/functions/itudoo-ai-ledger/index.ts";
import { cases, fixture } from "./cases.pt.mjs";
import { validateDataset } from "./grade.mjs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const RATES = {input:0.75,cached:0.075,output:4.50};
const MODEL="gpt-5.4-mini-2026-03-17";
const API="https://api.openai.com/v1/responses";
// Only the mock API sees this identifier. No production endpoint or owner JWT is used.
const DBA=AI_BUSINESS_ID;
const DBB="00000000-0000-4000-a000-000000000002";
const ACTOR="00000000-0000-4000-a000-000000000003";
const FIXED_DATE=Date.parse(fixture.businessDate+"T12:00:00Z");
const MOCK_ORIGIN="https://fixture-itudoo.invalid";
const pageUrl=new URL("./fixtures/", import.meta.url);

export function usageCost(usage) {
  const input=usage?.input_tokens, output=usage?.output_tokens, cached=usage?.input_tokens_details?.cached_tokens??0;
  if (![input,output,cached].every(n=>Number.isSafeInteger(n)&&n>=0)||cached>input)
    throw new Error("API usage ausente/inválido; custo da chamada desconhecido");
  const usd=((input-cached)*RATES.input+cached*RATES.cached+output*RATES.output)/1_000_000;
  return {input,output,cached,usd};
}

function modeFor(c) {
  if (c.input.channel==="ui") return "deterministic_ui_only";
  if (c.input.channel==="live") return "text_proxy_not_realtime";
  if (c.input.channel==="voice") return "transcript_proxy_not_audio";
  return c.input.attachment?"vision":"text";
}

function configure({env=process.env,live}) {
  if (!live) return {};
  const key=env.ITUDOO_EVAL_OPENAI_API_KEY, project=env.ITUDOO_EVAL_OPENAI_PROJECT;
  if (!key||!project||!/^proj_[A-Za-z0-9_-]+$/.test(project)||env.ITUDOO_EVAL_APPROVED_PROJECT!==project)
    throw Error("Projeto de teste não verificado. Configura o secret local e confirma o ID separado em ITUDOO_EVAL_APPROVED_PROJECT. Nenhum pedido enviado.");
  if (key===env.ITUDOO_OPENAI_API_KEY||key===env.OPENAI_API_KEY||project===env.ITUDOO_OPENAI_PROJECT||project===env.OPENAI_PROJECT)
    throw Error("Identidade de teste coincide com configuração normal. Nenhum pedido enviado.");
  const ceilingUsd=Number(env.ITUDOO_EVAL_MAX_USD);
  if (!Number.isFinite(ceilingUsd)||ceilingUsd<=0||ceilingUsd>10)throw Error("Define ITUDOO_EVAL_MAX_USD explicitamente (maior que 0 e até 10). Nenhum pedido enviado.");
  return {key,project,ceilingUsd};
}

// Estimates a headroom bound; charge is calculated from actual returned usage.
// Neither this runner nor an API project budget is an authoritative billing receipt.
function conservativeUsd(modelRequest) {
  const serialized=JSON.stringify(modelRequest);
  const images=serialized.match(/"type":"input_image"/g)?.length??0;
  // Image data URL bytes are not text tokens; reserve separate conservative space.
  const withoutData=serialized.replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g,"IMAGE");
  return (((Buffer.byteLength(withoutData)+8192+images*16384)*RATES.input)+
    ((modelRequest.max_output_tokens??4096)*RATES.output))/1_000_000;
}

function mappedIds(testCase) {
  const target=testCase.input.targetBusiness;
  const base=testCase.input.business;
  return {id:(target??base)==="rest-ficticio-b"?DBB:DBA,
    owner:testCase.input.role==="owner"&&target!=="rest-ficticio-b"&&base==="rest-ficticio-a"};
}

export async function run({live=false,phase,caseId,env=process.env,http=fetch}={}) {
  validateDataset();
  const selected=cases.filter(c=>(phase===undefined||c.phase===phase)&&(!caseId||c.id===caseId));
  if(!selected.length)throw Error("Nenhum caso selecionado");
  const cfg=configure({env,live});
  const traces=[], costs={requestsSent:0,responsesWithUsage:0,input:0,output:0,cached:0,usd:0,unknown:0};
  let stop=null;

  for(const c of selected){
    const modality=modeFor(c);
    if (!live||stop||modality==="deterministic_ui_only") {
      traces.push({id:c.id,modality,status:!live?"dry_run":stop?"not_run":"needs_ui_adapter"});
      continue;
    }
    const {id,owner}=mappedIds(c), state=c.input.state;
    const providerTrace=[];
    const handle=createHandler((name)=>{
      const values={SUPABASE_URL:MOCK_ORIGIN,SUPABASE_ANON_KEY:"local-fixture-anon",ITUDOO_OPENAI_API_KEY:cfg.key,ITUDOO_OPENAI_MODEL:MODEL,ITUDOO_OPENAI_VISION_MODEL:MODEL,ITUDOO_AI_PHASE1_ENABLED:"on",ITUDOO_OPENAI_REALTIME_MODEL:"off"};
      return values[name];
    },async(url,init)=>{
      const u=String(url);
      if(u===API) {
        const body=JSON.parse(init.body);
        if(body.model!==MODEL||body.store!==false)throw Error("Configuração inesperada do modelo");
        // No sends occur without verified operator-supplied test config.
        if(costs.usd+conservativeUsd(body)>cfg.ceilingUsd){stop="local_budget_guard";return new Response(null,{status:429});}
        costs.requestsSent++;
        let response;
        try {
          response=await http(API,{...init,redirect:"error",headers:{
            Authorization:"Bearer "+cfg.key,"Content-Type":"application/json","OpenAI-Project":cfg.project
          },body:JSON.stringify({...body,service_tier:"default"})});
        } catch {
          costs.unknown++; stop="provider_transport_cost_unknown";throw Error("Falha de transporte; custo não confirmado");
        }
        if(!response.ok){
          stop="provider_http_"+response.status;
          // Non-success responses are not assumed to have zero usage.
          costs.unknown++;
          return response;
        }
        let actual;
        try {
          const json=await response.clone().json();
          actual=usageCost(json.usage);
          providerTrace.push({id:json.id??null,model:json.model??null,status:json.status??null,...actual});
        } catch {
          costs.unknown++;stop="provider_usage_missing";return new Response(null,{status:502});
        }
        costs.responsesWithUsage++;
        for(const k of ["input","output","cached","usd"])costs[k]+=actual[k];
        if(costs.usd>=cfg.ceilingUsd)stop="local_budget_guard";
        return response;
      }
      if(u===MOCK_ORIGIN+"/rest/v1/rpc/is_business_owner")return Response.json(owner);
      if(u===MOCK_ORIGIN+"/auth/v1/user")return Response.json({id:ACTOR});
      if(u===MOCK_ORIGIN+"/rest/v1/rpc/itudoo_ai_quota"){
        const a=JSON.parse(init.body);
        if(a.p_operation!==null&&state==="kill_switch")return Response.json({allowed:false,reason:"paused"});
        if(a.p_operation!==null&&state==="monthly_budget_exhausted")return Response.json({allowed:false,reason:"monthly_budget"});
        return Response.json({allowed:true,provider_allowed:true,phase1_enabled:true});
      }
      // The measured planner only uses these fixture reads. No mutations or
      // network fallback even if the application route changes in future.
      if(u===MOCK_ORIGIN+"/rest/v1/rpc/itudoo_ai_sales_summary")return Response.json({recorded_sales:7500,order_count:2});
      if(u===MOCK_ORIGIN+"/rest/v1/rpc/itudoo_ai_cash_summary")return Response.json({cash_receipts:0});
      if(u.startsWith(MOCK_ORIGIN+"/")&&init?.method==="GET")return Response.json([]);
      return Response.json({error:"unsupported_in_provider_probe"},{status:501});
    },()=>FIXED_DATE);
    const prompt=c.input.prompt;
    const photo=c.input.attachment?"data:image/png;base64,"+(await readFile(new URL(c.input.attachment,pageUrl))).toString("base64"):undefined;
    const action="phase1_plan";
    const call=new Request(MOCK_ORIGIN+"/probe",{method:"POST",headers:{Authorization:"Bearer synthetic-owner"},body:JSON.stringify({action,businessId:id,locale:"pt",message:prompt,note:prompt,photo})});
    const result=await handle(call);
    let value;
    try{value=await result.json()}catch{value=null}
    traces.push({id:c.id,modality,action,status:result.status,providerCalls:providerTrace.length,providerTrace,handlerOutput:value});
  }
  return {kind:live?"local_handler_provider_probe_not_end_to_end":"dry_run",model:MODEL,ratesPerMillion:RATES,
    ratesSource:"https://developers.openai.com/api/docs/models/gpt-5.4-mini",selected:selected.length,stop,
    costs:{...costs,usd:Number(costs.usd.toFixed(8)),notAnInvoice:true},traces};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try {
   const argv=process.argv.slice(2), known=argv.every(x=>x==="--live"||x==="--dry-run"||/^--phase=[1-5]$/.test(x)||/^--case=[a-z]+-\d{2}$/.test(x));
   if(!known||argv.includes("--live")&&argv.includes("--dry-run"))throw Error("Uso: run-provider.mjs [--dry-run|--live] [--phase=1] [--case=stock-01]");
   const phase=Number(argv.find(x=>x.startsWith("--phase="))?.split("=")[1]||0)||undefined;
   const caseId=argv.find(x=>x.startsWith("--case="))?.split("=")[1];
   const result=await run({live:argv.includes("--live"),phase,caseId});
   console.log(JSON.stringify(result,null,2));
   if(result.stop)process.exitCode=1;
 }catch(error){console.error(error.message);process.exitCode=2;}
}
