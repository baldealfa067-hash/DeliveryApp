import {useEffect,useRef,useState} from "react";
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
const marketAsk=(s:string)=>/\b(?:lista de (?:compras?|feira)|ficha de compras?|liste (?:d.achats|de courses)|shopping list)\b/.test(normalizedQuantityText(s));

type Line={name:string;operation:"add_stock"|"rename_stock"|"create_stock"|"list_item";quantity:number|null;unit:string;new_name:string;category:"kitchen"|"bar";line_total:number|null;kind:string;uncertain:boolean};
type PreparedPlan={intent:Intent;lines:Line[];date:string;supplier:string};
type Preview={line:number;status:string;action?:string;enteredName?:string;name?:string;unit?:string;before?:number;after?:number;newName?:string;linkedMenuStock?:boolean};
type MarketEdit={name:string;operation:"add"|"set"|"subtract"|"remove";quantity:number|null;unit:string|null;category:"kitchen"|"bar"|null};
type MarketEditPlan={intent:"market_edit";edits:MarketEdit[]};
type MarketLine={category?:string;name?:string;product_name?:string;productName?:string;quantity?:number;unit?:string;line_total?:number};
type Reply={status:string;focus?:string|null;reason?:string;id?:string;list_id?:string;lines?:Preview[]|MarketLine[];issues?:{line?:number;field?:string;reason:string}[];supplier?:string;date?:string;at?:string;criterion?:{kind?:string}};
type MarketDraft=Reply & {list_id:string;lines:MarketLine[]};
const savedMarket=(r:Reply):r is MarketDraft=>typeof r.list_id==="string" && Array.isArray(r.lines);
type Receipt={id:string;at:string;lines:Preview[];can_undo?:boolean;undone_at?:string|null};
export type Plan={intent:Intent;lines:Partial<Line>[];supplier?:string|null;planned_on:string;automatic:boolean};
export type Phase1Route={intent:"report"|"pdf"|"reply"|"clarify"|"unsupported";topic?:string;name?:string|null;from?:string|null;to?:string|null;message?:string|null};
export type Phase1Command={id:string;message:string;photo?:File|null;locale:AiLanguage;plan?:Plan};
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
const number=(v:string)=>v.trim()!==""&&Number.isFinite(Number(v))?Number(v):null;
const fields="grid gap-2 rounded-xl border p-3 sm:grid-cols-2";
const err=(r:unknown)=>{if(!r||typeof r!=="object")throw new Error("response");return r as Reply};

export function RestaurantAiPhase1({businessId,command,language,onBusy,onPending,onRoute}:{businessId:string;command:Phase1Command|null;language:AiLanguage;onBusy:(busy:boolean)=>void;onPending?:(pending:boolean)=>void;onRoute?:(route:Phase1Route,command:Phase1Command)=>void}) {
 const qc=useQueryClient();const running=useRef(false);const scope=useRef(businessId);scope.current=businessId;
 const activeMarket=useRef<MarketDraft|null>(null);
 const pendingMarket=useRef<PreparedPlan|null>(null);
 const lastMarketAsk=useRef<string|null>(null);
 const awaitingMarket=useRef<{date:string;supplier:string}|null>(null);
 const latest=useRef<string|null>(null);const batchId=useRef<string|null>(null);
 const [plan,setPlan]=useState<PreparedPlan|null>(null);
 const [review,setReview]=useState<Reply|null>(null);const [done,setDone]=useState<Reply|null>(null);
 const [routed,setRouted]=useState(false);
 const [working,setWorking]=useState(false);const [message,setMessage]=useState<Phase1CopyKey|null>(null);
 useEffect(()=>{onBusy(working);},[working,onBusy]);
 useEffect(()=>{onPending?.(!!plan&&!done);},[plan,done,onPending]);
 const copy=(k:Phase1CopyKey)=>phase1Text(k,command?.locale??language);
 const receipts=useQuery({queryKey:["ai-phase1-receipts",businessId],retry:false,queryFn:async()=>{
  const r=await rpc("itudoo_ai_stock_batch_receipts",{p_business_id:businessId});return r.error?[]:(r.data as Receipt[]);
 }});
 const action=async(name:string,args:Record<string,unknown>={})=>{
   const r=await rpc(name,{p_business_id:businessId,...args});if(r.error)throw r.error;return err(r.data);
 };
 const invalidate=()=>{
  if(scope.current!==businessId)return;
  ["ai-phase1-receipts","restaurant-market-lists","restaurant-products","restaurant-stock","restaurant-inventory","restaurant-movements","menu-items"].forEach(key=>void qc.invalidateQueries({queryKey:[key]}));
 };
 const startWorking=()=>{if(running.current)return false;running.current=true;setWorking(true);return true};
 const finish=()=>{running.current=false;setWorking(false);void qc.invalidateQueries({queryKey:["itudoo-ai-ledger",businessId]});};
 const normalized=(p:Plan)=>({intent:p.intent,lines:p.lines.map(x=>({...blank(p.intent),...x,name:x.name??"",unit:x.unit??"",new_name:x.new_name??"",category:x.category??"kitchen"})) as Line[],date:p.planned_on,supplier:p.supplier??""});
 const submit=async(p:NonNullable<typeof plan>,id:string,auto=false)=>{
  if(p.lines.some(line=>line.uncertain)){setMessage("incomplete");return;}
  if(p.intent==="stock"){
   if(batchId.current){await action("itudoo_ai_cancel_stock_batch",{p_batch_id:batchId.current});batchId.current=null;}
   const r=await action("itudoo_ai_prepare_stock_batch",{p_request_id:crypto.randomUUID(),p_lines:p.lines.map(line=>({action:line.operation,name:line.name,amount:line.quantity,unit:line.unit||null,kind:line.kind||null,new_name:line.new_name||null}))});
   if(latest.current!==id||scope.current!==businessId){if(r.id&&r.status==="ready")await action("itudoo_ai_cancel_stock_batch",{p_batch_id:r.id});return;}
   batchId.current=r.status==="ready"?r.id??null:null;
   setReview(r);setMessage(r.status==="ready"?null:"incomplete");
  }else{
   const r=await action("itudoo_ai_create_market_draft",{p_request_id:id,p_date:p.date,p_auto:auto,
    p_supplier_name:p.supplier||null,p_items:auto?[]:p.lines.map(line=>({name:line.name,quantity:line.quantity,unit:line.unit||null,category:line.category,line_total:line.line_total}))});
   if(latest.current!==id||scope.current!==businessId)return;
   if(r.status==="draft"&&savedMarket(r)){activeMarket.current=r;awaitingMarket.current=null;pendingMarket.current=null;lastMarketAsk.current=null;setDone(r);setReview(null);setMessage("draft");invalidate();}
   else if(r.status==="empty"&&auto){activeMarket.current=null;awaitingMarket.current={date:p.date,supplier:p.supplier};setMessage("empty");}
   else{setReview(r);setMessage(r.status==="empty"?"empty":r.issues?.some(x=>x.field==="supplier")?"supplierIssue":r.issues?.some(x=>x.reason==="unknown_product")?"draftUnknown":"incomplete");}
  }
 };
 useEffect(()=>{
   if(!command){activeMarket.current=null;awaitingMarket.current=null;pendingMarket.current=null;lastMarketAsk.current=null;latest.current=null;running.current=false;setWorking(false);setRouted(false);setPlan(null);setReview(null);setDone(null);setMessage(null);return;}
   const current=command;latest.current=current.id;
   const draft=activeMarket.current;const awaiting=awaitingMarket.current;
   const pending=pendingMarket.current;const recentAsk=lastMarketAsk.current;
   // Command submission is disabled while this effect prepares its result.
   setWorking(true);running.current=true;setRouted(false);setPlan(null);setReview(null);setDone(null);setMessage("reviewing");
   void(async()=>{
    try{
     if(batchId.current){await action("itudoo_ai_cancel_stock_batch",{p_batch_id:batchId.current});batchId.current=null;}
     if(current.photo&&(current.photo.size>4_000_000||!["image/jpeg","image/png","image/webp"].includes(current.photo.type)))throw new Error("photo");
     let result:Plan|Phase1Route|MarketEditPlan|undefined=current.plan;
     const qty=!current.photo&&!result?targetMarketQuantity(current.message):null;
     if(qty!==null&&pending?.lines.length===1&&pending.lines[0].name.trim()){
      const line=pending.lines[0];
      if(line.line_total!==null&&line.quantity!==qty){setPlan(pending);setMessage("draftCost");return;}
      const updated={...pending,lines:[{...line,quantity:qty,uncertain:false}]};
      pendingMarket.current=updated;setPlan(updated);await submit(updated,current.id);return;
     }
     if(qty!==null&&draft){
      const lineName=(x:MarketLine)=>x.product_name??x.productName??x.name;
      const focus=draft.focus??(draft.lines.length===1?lineName(draft.lines[0]):undefined);
      const candidates=draft.lines.filter(x=>focus&&lineName(x)===focus);
      if(focus&&candidates.length===1){
       const category=candidates[0].category;
       result={intent:"market_edit",edits:[{name:focus,operation:"set",quantity:qty,unit:null,category:category==="bar"||category==="kitchen"?category:null}]};
      }
     }
     if(!result){
      const photo=current.photo?await fileData(current.photo):undefined;
      const marketContext=draft?{focus:draft.focus??null,items:draft.lines.map(x=>({
        name:x.product_name??x.productName??x.name,quantity:x.quantity,category:x.category,
      }))}:awaiting?{items:[],focus:null}:undefined;
      const r=await supabase.functions.invoke<Plan|Phase1Route|MarketEditPlan>("itudoo-ai-ledger",{body:{action:"phase1_plan",businessId,locale:current.locale,message:current.message,photo,...(!photo&&marketContext?{marketContext}:{}),...(!photo&&!marketContext&&recentAsk?{marketPrevious:recentAsk}:{})}});
      if(r.error||!r.data)throw new Error("identify");
      result=r.data;
     }
     if(latest.current!==current.id||scope.current!==businessId)return;
     if(result.intent==="market_edit"){
      if(!draft&&awaiting){
       if(result.edits.some(e=>!["add","set"].includes(e.operation)||e.quantity===null)){setMessage("draftFirstItem");return;}
       const p=normalized({intent:"market",planned_on:awaiting.date,supplier:awaiting.supplier,automatic:false,
        lines:result.edits.map(e=>({name:e.name,operation:"list_item",quantity:e.quantity,category:e.category??"kitchen",unit:e.unit??""}))});
       setPlan(p);await submit(p,current.id);return;
      }
      if(!draft){setMessage("draftUnavailable");return;}
      const r=await action("itudoo_ai_edit_market_draft",{p_list_id:draft.list_id,p_request_id:current.id,p_before:draft.lines,p_edits:result.edits});
      if(latest.current!==current.id||scope.current!==businessId)return;
      if(r.status==="draft"&&savedMarket(r)){
       activeMarket.current=r;setDone(r);setMessage("draftUpdated");invalidate();
      }else if(r.status==="stale"&&savedMarket(r)){
       activeMarket.current=r;setDone({...r,status:"draft"});setMessage("draftChanged");
      }else if(r.status==="unavailable"){
       activeMarket.current=null;setMessage("draftUnavailable");
      }else{
       setDone(draft);
       setMessage(r.status==="would_empty"?"draftWouldEmpty":r.reason==="category"?"draftCategory":
        r.reason==="priced_line"?"draftCost":r.reason==="not_in_list"?"draftNotInList":
        r.reason==="unknown_product"?"draftUnknown":r.reason==="quantity"?"draftQuantity":
        r.reason==="unit_mismatch"?"missingQty":"failed");
      }
      return;
     }
     if(result.intent!=="stock"&&result.intent!=="market"){
      if(result.intent==="clarify"&&!current.photo&&marketAsk(current.message))lastMarketAsk.current=current.message.slice(0,500);
      setRouted(true);setMessage(null);onRoute?.(result as Phase1Route,current);return;}
     if(result.intent==="market"){activeMarket.current=null;awaitingMarket.current=null;pendingMarket.current=null;lastMarketAsk.current=null;}
     const p=normalized(result as Plan);
     if(!p.lines.length&&!(result as Plan).automatic)p.lines=[blank(p.intent)];
     if(p.intent==="market"&&p.lines.some(x=>x.name.trim())){
      pendingMarket.current=p;
     }
     setPlan(p);setMessage(p.intent==="market"&&p.lines.length===1&&p.lines[0].name.trim()&&p.lines[0].quantity===null?"draftAskQuantity":null);
     if((result as Plan).automatic||p.lines.every(line=>line.name&&!line.uncertain&&(p.intent!=="market"||line.quantity!==null)))await submit(p,current.id,(result as Plan).automatic);
    }catch{if(latest.current===current.id)setMessage("failed");}
    finally{if(latest.current===current.id)finish();}
   })();
 // Isolate a freshly submitted command from the next command after asynchronous calls.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[businessId,command?.id]);
 const modify=(i:number,update:Partial<Line>)=>{
   if(plan){
    const modified={...plan,lines:plan.lines.map((x,index)=>index===i?{...x,...update}:x)};
    if(modified.intent==="market")pendingMarket.current=modified;
    setPlan(modified);
   }
   setReview(null);setMessage(null);
 };
 const showPreview=(lines:Preview[])=>lines.map((x,i)=><li key={i}>{x.name??x.enteredName}: {x.action==="rename_stock"?x.newName:`${x.before??"—"} → ${x.after??"—"} ${x.unit??""}`}
  {x.linkedMenuStock&&<small className="block">{phase1Text("linked",command?.locale??language)}</small>}</li>);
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
  {!!receipts.data?.length&&<details className="text-sm"><summary>{copy("history")}</summary>{receipts.data.map(r=><article className="p-2" key={r.id}>
   <time dateTime={r.at}>{new Date(r.at).toLocaleString(command?.locale??language,{timeZone:"Africa/Bissau"})}</time><ul>{showPreview(r.lines)}</ul>
   {r.undone_at?<p>{copy("undone")}</p>:r.can_undo&&<Button type="button" variant="ghost" disabled={working} onClick={()=>void undo(r.id)}>{copy("undo")}</Button>}
  </article>)}</details>}
  {!command&&message&&<p role="status">{copy(message)}</p>}
  {command&&!routed&&<section className="space-y-3 rounded-2xl border bg-white p-3" aria-label={plan?.intent==="market"?copy("market"):copy("stock")}>
   <p className="text-sm">{command.message}</p>{message&&<p role="status" className="text-sm">{copy(message)}</p>}
   {done?.status==="applied"&&<div><strong>{copy("receipt")}</strong><ul>{showPreview((done.lines??[]) as Preview[])}</ul></div>}
   {done?.status==="draft"&&<div className="space-y-2"><strong>{copy("market")}: {done.date}</strong>
    {done.supplier&&<p>{copy("supplier")}: {done.supplier}</p>}
    {done.criterion?.kind==="recent_sales_cover"&&<p className="text-sm">{copy("auto")}</p>}
    <ul>{((done.lines??[]) as MarketLine[]).map((x,i)=><li key={i}>{x.product_name??x.productName??x.name}: {x.quantity} {x.unit??""}{x.line_total!=null?` · ${x.line_total} FCFA`:""}</li>)}</ul>
    <Button type="button" variant="outline" disabled={working} onClick={async()=>{
     if(!startWorking())return;try{const r=await action("itudoo_ai_delete_market_draft",{p_list_id:done.list_id});
     if(r.status==="deleted"){if(activeMarket.current?.list_id===done.list_id)activeMarket.current=null;setDone(r);setMessage("deleted");invalidate();}else setMessage("failed");}catch{setMessage("failed");}finally{finish();}
    }}>{copy("delete")}</Button>
   </div>}
   {plan&&!done&&<fieldset disabled={working} className="space-y-3">
    <legend className="font-semibold">{copy(plan.intent==="stock"?"stock":"market")}</legend>
    {plan.intent==="market"&&<div className="grid gap-2 sm:grid-cols-2">
     <label>{copy("date")}<Input type="date" value={plan.date} onChange={e=>setPlan({...plan,date:e.target.value})}/></label>
     <label>{copy("supplier")}<Input value={plan.supplier} onChange={e=>setPlan({...plan,supplier:e.target.value})}/></label>
    </div>}
    {plan.lines.map((row,i)=>{
     const line=plan.intent==="market"?review?.issues?.find(x=>x.line===i+1):((review?.lines??[]) as Preview[]).find(x=>x.line===i+1);
     const issue=line&&("reason" in line?line.reason:line.status!=="ready"?line.status:null);
     return <div className={fields} key={i}>
      {plan.intent==="stock"&&<label>{copy("action")}<select className="block w-full rounded border p-2" value={row.operation} onChange={e=>modify(i,{operation:e.target.value as Line["operation"]})}><option value="add_stock">{copy("add")}</option><option value="rename_stock">{copy("rename")}</option><option value="create_stock">{copy("create")}</option></select></label>}
      <label>{copy("product")} {i+1}<Input value={row.name} maxLength={120} onChange={e=>modify(i,{name:e.target.value})}/></label>
      {row.operation==="rename_stock"?<label>{copy("newName")}<Input value={row.new_name} maxLength={120} onChange={e=>modify(i,{new_name:e.target.value})}/></label>:<>
       <label>{copy("quantity")}<Input type="number" min="0" step=".001" value={row.quantity??""} onChange={e=>modify(i,{quantity:number(e.target.value)})}/></label>
       <label>{copy("unit")}<Input value={row.unit} maxLength={30} onChange={e=>modify(i,{unit:e.target.value})}/></label>
      </>}
      {row.operation==="create_stock"&&<label>{copy("type")}<select className="block w-full rounded border p-2" value={row.kind} onChange={e=>modify(i,{kind:e.target.value})}><option value="">{copy("choose")}</option><option value="ingredient">{copy("ingredient")}</option><option value="resale">{copy("resale")}</option><option value="consumable">{copy("consumable")}</option></select></label>}
      {plan.intent==="market"&&<><label>{copy("category")}<select className="block w-full rounded border p-2" value={row.category} onChange={e=>modify(i,{category:e.target.value as Line["category"]})}><option value="kitchen">{copy("kitchen")}</option><option value="bar">{copy("bar")}</option></select></label>
       <label>{copy("cost")}<Input type="number" min="0" value={row.line_total??""} onChange={e=>modify(i,{line_total:number(e.target.value)})}/></label></>}
      {row.uncertain&&<label>{copy("unclear")} <input type="checkbox" aria-label={copy("understood")} onChange={e=>modify(i,{uncertain:!e.target.checked})}/></label>}
      {issue&&<p className="text-sm text-red-800">{copy(lineKeys[issue]??"incomplete")}</p>}
      <Button type="button" variant="ghost" onClick={()=>{setPlan({...plan,lines:plan.lines.filter((_,idx)=>idx!==i)});setReview(null);}}>{copy("remove")}</Button>
     </div>;
    })}
    <Button type="button" variant="ghost" disabled={plan.lines.length>=(plan.intent==="market"?50:10)} onClick={()=>{setPlan({...plan,lines:[...plan.lines,blank(plan.intent)]});setReview(null);}}>{copy("addLine")}</Button>
    {review?.status==="ready"&&plan.intent==="stock"?<div className="space-y-2"><p>{copy("allOrNothing")}</p><ul>{showPreview((review.lines??[]) as Preview[])}</ul><Button type="button" onClick={()=>void confirm()}>{copy("confirm")}</Button></div>:
     <Button type="button" disabled={!plan.lines.length||plan.lines.some(x=>x.uncertain)} onClick={async()=>{
      if(!startWorking())return;try{await submit(plan,command.id);}catch{setMessage("failed");}finally{finish();}
     }}>{copy(plan.intent==="market"?"saveDraft":"check")}</Button>}
    <Button type="button" variant="ghost" onClick={async()=>{
     if(!startWorking())return;
     try{if(batchId.current){await action("itudoo_ai_cancel_stock_batch",{p_batch_id:batchId.current});batchId.current=null;}setPlan(null);setReview(null);setMessage(null);}
     catch{setMessage("failed");}finally{finish();}
    }}>{copy("cancel")}</Button>
   </fieldset>}
  </section>}
 </div>;
}
