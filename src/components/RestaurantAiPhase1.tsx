import { marketLineName, projectMarketEdits, type MarketEdit, type MarketLine } from "@/lib/itudoo-ai-market-preview";
import type { Draft } from "../../supabase/functions/_shared/itudoo-ai-ledger-draft";
import type { MenuProposal } from "./RestaurantAiMenuReview";
import {useEffect,useId,useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {fileData} from "@/components/RestaurantAiLedger";
import {supabase} from "@/integrations/supabase/client";
import {type AiLanguage} from "@/lib/itudoo-ai-pilot-locale";
import {phase1Text,type Phase1CopyKey} from "@/lib/itudoo-ai-phase1-copy";

type Intent="stock"|"market";
const normalizedQuantityText=(text:string)=>text.normalize("NFD").replace(/\p{M}/gu,"").trim().toLowerCase().replace(/[.!]+$/,"").replace(/\s+/g," ");
export function targetMarketQuantity(text:string):number|null{
 const value=normalizedQuantityText(text);
 // These fully anchored forms are quantities, not a new action or a reduction *by* an amount.
 const matched=/^(?:(?:(?:pra|para) a quantidade )?(?:eu )?quero |(?:(?:agora )?(?:eu )?quero que (?:voce |tu )?)?(?:reduza|reduz|baixe|baixa|altere|altera|mude|muda|deixe|deixa) (?:a quantidade )?(?:para |pra |em )|(?:a quantidade (?:e|sera) |quantidade[: ]+)|(?:je veux |reduis (?:la quantite )?a |mets (?:la quantite )?a )|(?:i (?:want|need) |(?:reduce|change|set) (?:the quantity )?to ))?([0-9]{1,6}(?:[.,][0-9]{1,3})?|um|uma|dois|duas|tres|quatro|cinco|one|two|three|four|five|un|une|deux|trois|quatre|cinq)$/.exec(value);
 if(!matched||/\bem \S+$/.test(value))return null;
 const names:Record<string,number>={um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,one:1,two:2,three:3,four:4,five:5,un:1,une:1,deux:2,trois:3,quatre:4,cinq:5};
 const q=names[matched[1]]??Number(matched[1].replace(",","."));
 return Number.isFinite(q)&&q>=0.001&&q<=999999?q:null;
}
const juiceName=(name:string)=>/\b(?:sumos?|sucos?|jus|juices?)\b/.test(normalizedQuantityText(name));
// Only complete the focused line. A brand, flavour or another operation must
// never be inferred from a number. Let the planner handle longer requests.
function marketQuantityReply(text:string,row:MarketLine){
 const value=normalizedQuantityText(text);
 const count=/^(.+) (?:unidades?|un|units?|unites?)$/.exec(value);
 if(count)return {quantity:targetMarketQuantity(count[1]),unit:"un"};
 const name=normalizedQuantityText(marketLineName(row));
 const repeat=/^(.+) (sumos?|sucos?|juices?|jus)$/.exec(value);
 if(repeat&&repeat[2].replace(/^(sumo|suco|juice)s$/,"$1")===name.replace(/^(sumo|suco|juice)s$/,"$1")){
  return {quantity:targetMarketQuantity(repeat[1]),unit:null};
 }
 return {quantity:targetMarketQuantity(text),unit:null};
}
const marketAsk=(s:string)=>/\b(?:lista de (?:compras?|feira)|ficha de compras?|liste (?:d.achats|de courses)|shopping list)\b/.test(normalizedQuantityText(s));

type Line={name:string;operation:"add_stock"|"rename_stock"|"create_stock"|"list_item";quantity:number|null;unit:string;new_name:string;category:"kitchen"|"bar";line_total:number|null;kind:string;uncertain:boolean};
type PreparedPlan={intent:Intent;lines:Line[];date:string;supplier:string};
type Preview={line:number;status:string;action?:string;enteredName?:string;name?:string;unit?:string;before?:number;after?:number;newName?:string;linkedMenuStock?:boolean};
type MarketEditPlan={intent:"market_edit";edits:MarketEdit[]};
type Reply={status:string;focus?:string|null;reason?:string;id?:string;list_id?:string;lines?:Preview[]|MarketLine[];issues?:{line?:number;field?:string;reason:string}[];supplier?:string;date?:string;at?:string;criterion?:{kind?:string}};
type MarketDraft=Reply & {list_id:string;lines:MarketLine[]};
type ProposedEdit={draft:MarketDraft;edits:MarketEdit[];lines:MarketLine[];focus:string|null};
const savedMarket=(r:Reply):r is MarketDraft=>typeof r.list_id==="string" && Array.isArray(r.lines);
type Receipt={id:string;at:string;lines:Preview[];can_undo?:boolean;undone_at?:string|null};
export type Plan={intent:Intent;lines:Partial<Line>[];supplier?:string|null;planned_on:string;automatic:boolean};
import type { SupplierPaymentProposal } from "../../supabase/functions/_shared/itudoo-ai-supplier-payment-plan";
import type { PriceAdviceProposal } from "../../supabase/functions/_shared/itudoo-ai-price-advice-plan";
export type Phase1Route={intent:"report"|"pdf"|"reply"|"clarify"|"unsupported"|"menu_change"|"purchase_review"|"expense_review"|"payroll_pending_month"|"payroll_payment_review"|"supplier_payment_review"|"price_advice";priceAdvice?:PriceAdviceProposal;supplierPayment?:SupplierPaymentProposal;month?:string;menu?:MenuProposal;purchase?:Draft;expense?:Draft;expenseKind?:"operational"|"personal"|null;topic?:string;name?:string|null;from?:string|null;to?:string|null;message?:string|null};
export type Phase1HistoryEntry={question:string;answer:string};
export type Phase1Command={id:string;message:string;photo?:File|null;locale:AiLanguage;plan?:Plan;history?:Phase1HistoryEntry[];persistText?:boolean};
export function voiceStockPlan(data:unknown,day:string):Plan|null {
 if(!Array.isArray(data)||data.length<1||data.length>10)return null;
 const lines:Partial<Line>[]=[];
 for(const x of data){
  if(!x||typeof x!=="object"||!["add_stock","rename_stock"].includes(x.operation))return null;
  lines.push({operation:x.operation,name:typeof x.name==="string"?x.name.slice(0,120):"",
   unit:typeof x.unit==="string"?x.unit.slice(0,30):"",quantity:typeof x.quantity==="number"&&Number.isFinite(x.quantity)?x.quantity:null,
   new_name:typeof x.new_name==="string"?x.new_name.slice(0,120):"",uncertain:x.uncertain!==false});
 }
 return {intent:"stock",lines,supplier:null,planned_on:day,automatic:false};
}
const blank=(intent:Intent):Line=>({name:"",operation:intent==="market"?"list_item":"add_stock",quantity:null,unit:"",new_name:"",category:"kitchen",line_total:null,kind:"",uncertain:false});
const rpc=supabase.rpc.bind(supabase) as unknown as (name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:unknown}>;
const lineKeys:Record<string,Phase1CopyKey>={product_match:"missingName",unknown_product:"missingName",ambiguous_product:"missingName",quantity_unit:"missingQty",unit_mismatch:"missingQty",duplicate_line:"duplicate",duplicate_name:"duplicate",duplicate_product:"duplicate",new_fields:"newFields"};
const catalogueReady=(line:Line)=>line.operation!=="create_stock"||!!(line.name.trim()&&line.unit.trim()&&line.kind&&line.quantity!==null);
const number=(v:string)=>v.trim()!==""&&Number.isFinite(Number(v))?Number(v):null;
const fields="grid gap-2 rounded-xl border p-3 sm:grid-cols-2";
const err=(r:unknown)=>{if(!r||typeof r!=="object")throw new Error("response");return r as Reply};

export function RestaurantAiPhase1({businessId,command,language,onBusy,onPending,onRoute,onTool}:{onTool?:(tool:string,id:string,outcome?:"cancelled"|"failed")=>void;businessId:string;command:Phase1Command|null;language:AiLanguage;onBusy:(busy:boolean)=>void;onPending?:(pending:boolean)=>void;onRoute?:(route:Phase1Route,command:Phase1Command)=>void}) {
 const qc=useQueryClient();const running=useRef(false);const scope=useRef(businessId);scope.current=businessId;
 const activeMarket=useRef<MarketDraft|null>(null);
 const pendingMarket=useRef<PreparedPlan|null>(null);
 const lastMarketAsk=useRef<string|null>(null);
 const localFocus=useRef<string|null>(null);
 const localMarketEdit=useRef<ProposedEdit|null>(null);
 const [marketEdit,setMarketEdit]=useState<ProposedEdit|null>(null);
 const [suggestedMarket,setSuggestedMarket]=useState(false);
 const [confirmDelete,setConfirmDelete]=useState(false);
 const latest=useRef<string|null>(null);const batchId=useRef<string|null>(null);
 const [plan,setPlan]=useState<PreparedPlan|null>(null);
 const [review,setReview]=useState<Reply|null>(null);const [done,setDone]=useState<Reply|null>(null);
 const [routed,setRouted]=useState(false);
 const [working,setWorking]=useState(false);const [message,setMessage]=useState<Phase1CopyKey|null>(null);
 useEffect(()=>{onBusy(working);},[working,onBusy]);
 useEffect(()=>{onPending?.((!!plan&&!done)||!!marketEdit||confirmDelete);},[plan,done,marketEdit,confirmDelete,onPending]);
 const fieldDescriptions=useId();
 const copy=(k:Phase1CopyKey)=>phase1Text(k,command?.locale??language);
 const receipts=useQuery({queryKey:["ai-phase1-receipts",businessId],retry:false,queryFn:async()=>{
  const r=await rpc("itudoo_ai_stock_batch_receipts",{p_business_id:businessId});return r.error?[]:(r.data as Receipt[]);
 }});
 const juiceChoices=useQuery({
  queryKey:["ai-market-juice",businessId],
  enabled:!!command&&!done&&plan?.intent==="market"&&plan.lines.some(row=>juiceName(row.name)),
  staleTime:60000,gcTime:0,retry:false,
  queryFn:async()=>{
   const {data,error}=await supabase.from("restaurant_products").select("name").eq("business_id",businessId)
    .or("name.ilike.*sumo*,name.ilike.*suco*,name.ilike.*jus*,name.ilike.*juice*").order("name");
   if(error)throw error;
   return data.filter(item=>juiceName(item.name));
  }
 });
 const action=async(name:string,args:Record<string,unknown>={})=>{
   const r=await rpc(name,{p_business_id:businessId,...args});if(r.error)throw r.error;return err(r.data);
 };
 const invalidate=()=>{
  if(scope.current!==businessId)return;
  ["ai-phase1-receipts","restaurant-market-lists","restaurant-products","restaurant-stock","restaurant-inventory","restaurant-movements","menu-items"].forEach(key=>void qc.invalidateQueries({queryKey:[key]}));
 };
 const startWorking=()=>{if(running.current)return false;running.current=true;setWorking(true);return true};
 const finish=()=>{running.current=false;setWorking(false);void qc.invalidateQueries({queryKey:["itudoo-ai-ledger",businessId]});};
 const normalized=(p:Plan)=>({intent:p.intent,lines:p.lines.map(x=>({...blank(p.intent),...x,name:x.name??"",unit:x.unit??"",new_name:x.new_name??"",kind:x.kind??"",category:x.category??"kitchen"})) as Line[],date:p.planned_on,supplier:p.supplier??""});
 const updatePlan=(p:PreparedPlan)=>{
   if(p.intent==="market")pendingMarket.current=p;
   setPlan(p);
 };
 const setEdit=(edit:ProposedEdit|null)=>{localMarketEdit.current=edit;setMarketEdit(edit);};
 const marketLines=(items:MarketLine[])=>items.map(line=>({...blank("market"),name:marketLineName(line),quantity:line.quantity??null,unit:line.unit??"",
  category:line.category==="bar"?"bar" as const:"kitchen" as const,line_total:line.line_total??null,uncertain:line.uncertain??false}));
 const submit=async(p:NonNullable<typeof plan>,id:string)=>{
  if(p.lines.some(line=>line.uncertain)){setMessage("incomplete");return;}
  if(p.lines.some(line=>!catalogueReady(line))){setMessage("newFields");return;}
  if(p.intent==="stock"){
   if(batchId.current){await action("itudoo_ai_cancel_stock_batch",{p_batch_id:batchId.current});batchId.current=null;}
   const r=await action("itudoo_ai_prepare_stock_batch",{p_request_id:crypto.randomUUID(),p_lines:p.lines.map(line=>({action:line.operation,name:line.name,amount:line.quantity,unit:line.unit||null,kind:line.kind||null,new_name:line.new_name||null}))});
   if(latest.current!==id||scope.current!==businessId){if(r.id&&r.status==="ready")await action("itudoo_ai_cancel_stock_batch",{p_batch_id:r.id});return;}
   batchId.current=r.status==="ready"?r.id??null:null;
   setReview(r);setMessage(r.status==="ready"?null:"incomplete");
  }else{
   const r=await action("itudoo_ai_create_market_draft",{p_request_id:id,p_date:p.date,p_auto:false,
    p_supplier_name:p.supplier||null,p_items:p.lines.map(line=>({name:line.name,quantity:line.quantity,unit:line.unit||null,category:line.category,line_total:line.line_total}))});
   if(latest.current!==id||scope.current!==businessId)return;
   if(r.status==="draft"&&savedMarket(r)){activeMarket.current=r;pendingMarket.current=null;localFocus.current=r.focus??localFocus.current;lastMarketAsk.current=null;setDone(r);setReview(null);setMessage("draft");invalidate();}
   else{setReview(r);setMessage(r.status==="empty"?"empty":r.issues?.some(x=>x.field==="supplier")?"supplierIssue":r.issues?.some(x=>x.reason==="unknown_product")?"draftUnknown":"incomplete");}
  }
 };
 useEffect(()=>{
   if(!command){activeMarket.current=null;pendingMarket.current=null;localFocus.current=null;setEdit(null);setSuggestedMarket(false);setConfirmDelete(false);lastMarketAsk.current=null;latest.current=null;running.current=false;setWorking(false);setRouted(false);setPlan(null);setReview(null);setDone(null);setMessage(null);return;}
   const current=command;latest.current=current.id;
   const draft=activeMarket.current;const priorEdit=localMarketEdit.current;
   const pending=pendingMarket.current;const recentAsk=lastMarketAsk.current;
   const currentLines=priorEdit?.lines??pending?.lines??draft?.lines;
   const focused=priorEdit?priorEdit.focus:localFocus.current??draft?.focus??null;
   setMarketEdit(null);setConfirmDelete(false);
   // Command submission is disabled while this effect prepares its result.
   setWorking(true);running.current=true;setRouted(false);setPlan(null);setReview(null);setDone(null);setMessage("reviewing");
   void(async()=>{
    try{
     if(batchId.current){await action("itudoo_ai_cancel_stock_batch",{p_batch_id:batchId.current});batchId.current=null;}
     if(current.photo&&(current.photo.size>4_000_000||!["image/jpeg","image/png","image/webp"].includes(current.photo.type)))throw new Error("photo");
     let result:Plan|Phase1Route|MarketEditPlan|undefined=current.plan;
     if(!current.photo&&!result&&currentLines){
      const available=currentLines.filter(x=>marketLineName(x).trim());
      const focus=focused??(available.length===1?marketLineName(available[0]):null);
      const candidates=available.filter(x=>focus&&marketLineName(x)===focus);
      if(focus&&candidates.length===1){
       const category=candidates[0].category;
       const {quantity,unit}=marketQuantityReply(current.message,candidates[0]);
       if(quantity!==null)result={intent:"market_edit",edits:[{name:focus,operation:"set",quantity,unit,category:category==="bar"||category==="kitchen"?category:null}]};
      }
     }
     if(!result){
      const photo=current.photo?await fileData(current.photo):undefined;
      const marketContext=currentLines?{focus:focused,items:currentLines.flatMap(x=>{
        const name=marketLineName(x);
        return name&&typeof x.quantity==="number"&&x.quantity>0?[{name,quantity:x.quantity,category:x.category}]:[];
      })}:undefined;
      const r=await supabase.functions.invoke<Plan|Phase1Route|MarketEditPlan>("itudoo-ai-ledger",{body:{action:"phase1_plan",confirmationUi:"batch-v2",businessId,locale:current.locale,message:current.message,photo,...(current.history?.length?{conversationHistory:current.history}:{}),...(!photo&&marketContext?{marketContext}:{}),...(!photo&&!marketContext&&recentAsk?{marketPrevious:recentAsk}:{})}});
      if(r.error||!r.data)throw new Error("identify");
      result=r.data;
     }
     if(latest.current!==current.id||scope.current!==businessId)return;
     if(["stock","market","market_edit"].includes(result.intent))onTool?.(result.intent,current.id);
     if(result.intent==="market_edit"){
      if(!currentLines){setMessage("draftUnavailable");return;}
      const projected=projectMarketEdits(currentLines,result.edits);
      if("error" in projected){
       if(pending&&projected.error==="draftWouldEmpty"){
        localFocus.current=null;updatePlan({...pending,lines:[blank("market")]});setMessage("draftFirstItem");return;
       }
       if(priorEdit)setMarketEdit(priorEdit);
       else if(pending)setPlan(pending);
       else if(draft)setDone(draft);
       setMessage(projected.error);return;
      }
      if(pending){
       localFocus.current=projected.focus;
       updatePlan({...pending,lines:marketLines(projected.lines)});
      }else if(draft){
       const nextEdits=[...(priorEdit?.edits??[]),...result.edits];
       if(nextEdits.length>10){if(priorEdit)setMarketEdit(priorEdit);else setDone(draft);setMessage("incomplete");return;}
       setEdit({draft,edits:nextEdits,lines:projected.lines,focus:projected.focus});
      }
      setMessage("draftPreview");return;
     }
     if(result.intent!=="stock"&&result.intent!=="market"){
      if(result.intent==="clarify"&&!current.photo&&marketAsk(current.message))lastMarketAsk.current=current.message.slice(0,500);
      setRouted(true);setMessage(null);onRoute?.(result as Phase1Route,current);return;}
     if(result.intent==="market"){
      activeMarket.current=null;pendingMarket.current=null;localFocus.current=null;setEdit(null);lastMarketAsk.current=null;
      const p=normalized(result);
      setSuggestedMarket(result.automatic);
      if(result.automatic){
       const r=await action("itudoo_ai_suggest_market_draft");
       if(latest.current!==current.id||scope.current!==businessId)return;
       if(r.status!=="preview"&&r.status!=="empty")throw new Error("market_preview");
       p.lines=marketLines((r.lines??[]) as MarketLine[]);
      }
      if(!p.lines.length)p.lines=[blank("market")];
      if(p.lines.length===1)localFocus.current=p.lines[0].name||null;
      updatePlan(p);
      setMessage(!p.lines.some(line=>line.name)&&result.automatic?"empty":
       p.lines.length===1&&p.lines[0].name.trim()&&p.lines[0].quantity===null?"draftAskQuantity":"draftPreview");
      return;
     }
     const p=normalized(result);
     if(!p.lines.length)p.lines=[blank("stock")];
     setPlan(p);setMessage(p.lines.some(line=>!catalogueReady(line))?"newFields":null);
     if(p.lines.every(line=>line.name&&!line.uncertain&&catalogueReady(line)))await submit(p,current.id);
    }catch{if(latest.current===current.id)setMessage("failed");}
    finally{if(latest.current===current.id)finish();}
   })();
 // Isolate a freshly submitted command from the next command after asynchronous calls.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[businessId,command?.id]);
 const modify=(i:number,update:Partial<Line>)=>{
   if(plan){
    const modified={...plan,lines:plan.lines.map((x,index)=>index===i?{...x,...update}:x)};
    if(modified.intent==="market"&&update.name&&localFocus.current===plan.lines[i].name)localFocus.current=update.name;
    updatePlan(modified);
   }
   setReview(null);setMessage(null);
 };
 const showPreview=(lines:Preview[])=>lines.map((x,i)=><li key={i}>{x.name??x.enteredName}: {x.action==="rename_stock"?x.newName:`${x.before??"—"} → ${x.after??"—"} ${x.unit??""}`}
  {x.linkedMenuStock&&<small className="block">{phase1Text("linked",command?.locale??language)}</small>}</li>);
 const confirmMarketEdit=async(p:ProposedEdit,id:string)=>{
  if(localMarketEdit.current!==p||!startWorking())return;
  try{
   const r=await action("itudoo_ai_edit_market_draft",{p_list_id:p.draft.list_id,p_request_id:id,p_before:p.draft.lines,p_edits:p.edits});
   if(latest.current!==id||scope.current!==businessId)return;
   if(r.status==="draft"&&savedMarket(r)){
    activeMarket.current=r;localFocus.current=r.focus??p.focus;setEdit(null);setDone(r);setMessage("draftUpdated");invalidate();
   }else if(r.status==="stale"&&savedMarket(r)){
    activeMarket.current=r;localFocus.current=r.focus??null;setEdit(null);setDone({...r,status:"draft"});setMessage("draftChanged");
   }else if(r.status==="unavailable"){
    activeMarket.current=null;localFocus.current=null;setEdit(null);setMessage("draftUnavailable");
   }else{
    setMessage(r.status==="would_empty"?"draftWouldEmpty":r.reason==="category"?"draftCategory":
     r.reason==="priced_line"?"draftCost":r.reason==="not_in_list"?"draftNotInList":
     r.reason==="unknown_product"?"draftUnknown":r.reason==="quantity"?"draftQuantity":
     r.reason==="unit_mismatch"?"missingQty":"failed");
   }
  }catch{setMessage("failed");}finally{finish();}
 };
 const undo=async(id:string)=>{
  if(!startWorking())return;
  try{const r=await action("itudoo_ai_undo_stock_batch",{p_batch_id:id});
   setMessage(r.status==="undone"?"undone":"staleUndo");invalidate();
  }catch{setMessage("failed");}finally{finish();}
 };
 const confirm=async()=>{
  if(!review?.id||review.status!=="ready"||!startWorking())return;
  try{
   const r=await action("itudoo_ai_apply_stock_batch",{p_batch_id:review.id});
   if(r.status==="applied"){setDone(r);setMessage("saved");invalidate();}else{setReview(null);setMessage("stale");}
  }catch{setMessage("failed");}finally{finish();}
 };
 return <div className="space-y-3">
  {!!receipts.data?.length&&<details className="text-sm"><summary className="w-fit cursor-pointer rounded px-1 py-2 font-medium text-orange-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{copy("history")}</summary>{receipts.data.map(r=><article className="p-2" key={r.id}>
   <time dateTime={r.at}>{new Date(r.at).toLocaleString(command?.locale??language,{timeZone:"Africa/Bissau"})}</time><ul>{showPreview(r.lines)}</ul>
   {r.undone_at?<p>{copy("undone")}</p>:r.can_undo&&<Button type="button" variant="ghost" disabled={working} onClick={()=>void undo(r.id)}>{copy("undo")}</Button>}
  </article>)}</details>}
  {!command&&message&&<p role="status">{copy(message)}</p>}
  {command&&!routed&&<section className="space-y-3" aria-label={plan?.intent==="market"||marketEdit||done?.status==="draft"?copy("market"):copy("stock")}>
   <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl rounded-br-sm bg-primary/10 px-4 py-2 text-sm">{command.message}</p>{message&&<p role="status" className="text-sm">{copy(message)}</p>}
   {done?.status==="applied"&&<div><strong>{copy("receipt")}</strong><ul>{showPreview((done.lines??[]) as Preview[])}</ul></div>}
   {done?.status==="draft"&&<div className="space-y-2"><strong>{copy("market")}: {done.date}</strong>
    {done.supplier&&<p>{copy("supplier")}: {done.supplier}</p>}
    {done.criterion?.kind==="recent_sales_cover"&&<p className="text-sm">{copy("auto")}</p>}
    <ul>{((done.lines??[]) as MarketLine[]).map((x,i)=><li key={i}>{x.product_name??x.productName??x.name}: {x.quantity} {x.unit??""}{x.line_total!=null?` · ${x.line_total} FCFA`:""}</li>)}</ul>
    {confirmDelete?<div className="space-y-2">
     <p>{copy("draftDeletePreview")}</p>
     <Button type="button" variant="destructive" disabled={working} onClick={async()=>{
      if(!startWorking())return;
      try{const r=await action("itudoo_ai_delete_market_draft",{p_list_id:done.list_id});
       if(r.status==="deleted"){if(activeMarket.current?.list_id===done.list_id)activeMarket.current=null;localFocus.current=null;setConfirmDelete(false);setDone(r);setMessage("deleted");invalidate();}
       else setMessage("failed");
      }catch{setMessage("failed");}finally{finish();}
     }}>{copy("approveDraftDelete")}</Button>
     <Button type="button" variant="ghost" disabled={working} onClick={()=>setConfirmDelete(false)}>{copy("cancel")}</Button>
    </div>:<Button type="button" variant="outline" disabled={working} onClick={()=>setConfirmDelete(true)}>{copy("delete")}</Button>}
   </div>}
   {marketEdit&&<fieldset className="space-y-2" disabled={working}>
    <legend className="font-semibold">{copy("market")}: {marketEdit.draft.date}</legend>
    {marketEdit.draft.supplier&&<p>{copy("supplier")}: {marketEdit.draft.supplier}</p>}
    <ul>{marketEdit.lines.map((x,i)=><li key={i}>{marketLineName(x)}: {x.quantity} {x.unit??""} · {copy(x.category==="bar"?"bar":"kitchen")}{x.line_total!=null?` · ${x.line_total} FCFA`:""}</li>)}</ul>
    <Button type="button" onClick={()=>void confirmMarketEdit(marketEdit,command.id)}>{copy("approveDraftEdit")}</Button>
    <Button type="button" variant="ghost" onClick={()=>{onTool?.("market_edit",command.id,"cancelled");setDone(marketEdit.draft);setEdit(null);setMessage(null);}}>{copy("cancel")}</Button>
   </fieldset>}
   {plan&&!done&&<fieldset disabled={working} className="space-y-3">
    <legend className="font-semibold">{copy(plan.intent==="stock"?"stock":"market")}</legend>
    {plan.intent==="market"&&message!=="draftPreview"&&<p className="text-sm">{copy("draftPreview")}</p>}
    {plan.intent==="market"&&suggestedMarket&&<p className="text-sm">{copy("auto")}</p>}
    {plan.intent==="market"&&<div className="grid gap-2 sm:grid-cols-2">
     <label>{copy("date")}<Input type="date" value={plan.date} onChange={e=>updatePlan({...plan,date:e.target.value})}/></label>
     <label>{copy("supplier")}<Input value={plan.supplier} onChange={e=>updatePlan({...plan,supplier:e.target.value})}/></label>
    </div>}
    {plan.lines.map((row,i)=>{
     const line=plan.intent==="market"?review?.issues?.find(x=>x.line===i+1):((review?.lines??[]) as Preview[]).find(x=>x.line===i+1);
     const issue=line&&("reason" in line?line.reason:line.status!=="ready"?line.status:null);
     const errorId=issue?`${fieldDescriptions}-line-${i}`:undefined;
     return <fieldset className={fields} key={i} aria-describedby={errorId}>
      <legend className="sr-only">{copy("product")} {i+1}</legend>
      {plan.intent==="stock"&&<label>{copy("action")}<select className="block w-full rounded border p-2" value={row.operation} onChange={e=>modify(i,{operation:e.target.value as Line["operation"]})}><option value="add_stock">{copy("add")}</option><option value="rename_stock">{copy("rename")}</option><option value="create_stock">{copy("create")}</option></select></label>}
      <label>{copy("product")} {i+1}<Input value={row.name} maxLength={120} onChange={e=>modify(i,{name:e.target.value})}/></label>
      {plan.intent==="market"&&juiceName(row.name)&&!!juiceChoices.data?.length&&
       <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <span className="text-sm">{copy("catalogueChoices")}</span>
        {juiceChoices.data.map(({name})=><Button type="button" key={name} variant="outline"
         className="h-auto whitespace-normal break-words" aria-pressed={row.name===name}
         onClick={()=>modify(i,{name})}>{name}</Button>)}
       </div>}
      {row.operation==="rename_stock"?<label>{copy("newName")}<Input value={row.new_name} maxLength={120} onChange={e=>modify(i,{new_name:e.target.value})}/></label>:<>
       <label>{copy("quantity")}<Input type="number" min="0" step=".001" value={row.quantity??""} onChange={e=>modify(i,{quantity:number(e.target.value)})}/></label>
       <label>{copy("unit")}<Input value={row.unit} maxLength={30} onChange={e=>modify(i,{unit:e.target.value})}/></label>
      </>}
      {row.operation==="create_stock"&&<label>{copy("type")}<select className="block w-full rounded border p-2" value={row.kind} onChange={e=>modify(i,{kind:e.target.value})}><option value="">{copy("choose")}</option><option value="ingredient">{copy("ingredient")}</option><option value="resale">{copy("resale")}</option><option value="consumable">{copy("consumable")}</option></select></label>}
      {plan.intent==="market"&&<><label>{copy("category")}<select className="block w-full rounded border p-2" value={row.category} onChange={e=>modify(i,{category:e.target.value as Line["category"]})}><option value="kitchen">{copy("kitchen")}</option><option value="bar">{copy("bar")}</option></select></label>
       <label>{copy("cost")}<Input type="number" min="0" value={row.line_total??""} onChange={e=>modify(i,{line_total:number(e.target.value)})}/></label></>}
      {row.uncertain&&<label>{copy("unclear")} <input type="checkbox" aria-label={copy("understood")} onChange={e=>modify(i,{uncertain:!e.target.checked})}/></label>}
      {issue&&<p id={errorId} role="status" className="text-sm text-red-800">{copy(lineKeys[issue]??"incomplete")}</p>}
      <Button type="button" variant="ghost" aria-label={`${copy("remove")} · ${copy("product")} ${i+1}`} onClick={()=>{updatePlan({...plan,lines:plan.lines.filter((_,idx)=>idx!==i)});setReview(null);}}>{copy("remove")}</Button>
     </fieldset>;
    })}
    <Button type="button" variant="ghost" disabled={plan.lines.length>=(plan.intent==="market"?50:10)} onClick={()=>{updatePlan({...plan,lines:[...plan.lines,blank(plan.intent)]});setReview(null);}}>{copy("addLine")}</Button>
    {review?.status==="ready"&&plan.intent==="stock"?<div className="space-y-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3"><p id={`${fieldDescriptions}-confirm`}>{copy("allOrNothing")}</p><ul className="space-y-1">{showPreview((review.lines??[]) as Preview[])}</ul><Button type="button" aria-describedby={`${fieldDescriptions}-confirm`} onClick={()=>void confirm()}>{copy("confirm")}</Button></div>:
     <Button type="button" disabled={!plan.lines.length||plan.lines.some(x=>x.uncertain||!catalogueReady(x)||(plan.intent==="market"&&(!x.name.trim()||x.quantity===null||x.quantity<0.001)))} onClick={async()=>{
      if(!startWorking())return;try{await submit(plan,command.id);}catch{setMessage("failed");}finally{finish();}
     }}>{copy(plan.intent==="market"?"saveDraft":"check")}</Button>}
    <Button type="button" variant="ghost" onClick={async()=>{
     if(!startWorking())return;
     try{if(batchId.current){await action("itudoo_ai_cancel_stock_batch",{p_batch_id:batchId.current});batchId.current=null;}
      else onTool?.(plan.intent,command.id,"cancelled");
      if(plan.intent==="market"){pendingMarket.current=null;localFocus.current=null;setSuggestedMarket(false);}setPlan(null);setReview(null);setMessage(null);}
     catch{setMessage("failed");}finally{finish();}
    }}>{copy("cancel")}</Button>
   </fieldset>}
  </section>}
 </div>;
}
