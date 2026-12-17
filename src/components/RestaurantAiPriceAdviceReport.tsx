import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { analyzeRestaurantPrice, restaurantMenuPriceScenarios, type PriceCostEvidence } from "@/lib/itudoo-ai-price-advice";
import type { PromotionFields } from "@/lib/menuPromotions";
import type { PriceAdviceProposal } from "../../supabase/functions/_shared/itudoo-ai-price-advice-plan";
import type { AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

type MenuOption={id:string;name:string;price:number};
type MenuEvidence=MenuOption&PromotionFields;
type PriceAdviceRpc=
  | { status:"ready";menu:MenuEvidence;sale_unit:"un";product_id:string;evidence:PriceCostEvidence }
  | { status:"unit_unverified"|"no_recent_cost"|"cost_unverified"|"no_item" };
const text={
 pt:{title:"Sugestão de preço",select:"Artigo do menu",choose:"Selecionar",target:"Margem bruta pretendida (%)",
  scenario:"Preço hipotético (CFA)",check:"Calcular",loading:"A consultar…",error:"Não consegui verificar o preço e o custo.",
  unit_unverified:"A unidade da compra não está confirmada como equivalente a uma unidade de venda.",
  no_recent_cost:"Não encontrei uma compra comparável nos últimos 31 dias.",cost_unverified:"Não consegui verificar o custo da compra mais recente.",
  no_item:"Não encontrei esse artigo neste restaurante.",base:"Preço base do menu",actual:"Preço público atual, com promoção e arredondamento",
  hypothetical:"Preço hipotético (não está publicado)",gross:"Ganho bruto por unidade",margin:"Margem bruta",markup:"Acréscimo sobre o custo",
  cost:"Custo por unidade",evidence:"Compra de referência",quantity:"unidades",min:"Preço final mínimo para a margem indicada",
  note:"Estimativa de ganho bruto, antes de outras despesas. Nada foi alterado."},
 fr:{title:"Suggestion de prix",select:"Article du menu",choose:"Sélectionner",target:"Marge brute souhaitée (%)",
  scenario:"Prix hypothétique (CFA)",check:"Calculer",loading:"Consultation…",error:"Impossible de vérifier le prix et le coût.",
  unit_unverified:"L’unité d’achat n’est pas confirmée comme équivalente à une unité vendue.",
  no_recent_cost:"Aucun achat comparable trouvé sur les 31 derniers jours.",cost_unverified:"Impossible de vérifier le coût du dernier achat.",
  no_item:"Cet article n’a pas été trouvé dans ce restaurant.",base:"Prix de base du menu",actual:"Prix public actuel, promotion et arrondi inclus",
  hypothetical:"Prix hypothétique (non publié)",gross:"Gain brut par unité",margin:"Marge brute",markup:"Majoration du coût",
  cost:"Coût unitaire",evidence:"Achat de référence",quantity:"unités",min:"Prix final minimum pour la marge indiquée",
  note:"Estimation du gain brut, avant les autres frais. Rien n’a été modifié."},
 en:{title:"Price suggestion",select:"Menu item",choose:"Select",target:"Target gross margin (%)",
  scenario:"Hypothetical price (CFA)",check:"Calculate",loading:"Checking…",error:"Couldn’t verify the price and cost.",
  unit_unverified:"The purchase unit isn’t confirmed as equivalent to one unit sold.",
  no_recent_cost:"No comparable purchase in the last 31 days.",cost_unverified:"Couldn’t verify the latest purchase cost.",
  no_item:"That item wasn’t found for this restaurant.",base:"Base menu price",actual:"Current public price with promotion and rounding",
  hypothetical:"Hypothetical price (not published)",gross:"Gross profit per unit",margin:"Gross margin",markup:"Markup on cost",
  cost:"Unit cost",evidence:"Reference purchase",quantity:"units",min:"Minimum final price for the target margin",
  note:"Estimated gross profit, before other expenses. Nothing was changed."},
} as const;

type Report={menu:MenuEvidence; analysis:Extract<ReturnType<typeof analyzeRestaurantPrice>,{ok:true}>};
type VisibleStatus="idle"|"loading"|"error"|Exclude<PriceAdviceRpc["status"],"ready">|"ready";
type ReadRpc=(name:"itudoo_ai_price_advice_context", args:{p_business_id:string;p_menu_item_id:string})=>PromiseLike<{data:unknown;error:unknown}>;

function decode(value:unknown, id:string):PriceAdviceRpc|null {
 if(!value||typeof value!=="object")return null;
 const v=value as PriceAdviceRpc;
 if(v.status==="no_item"||v.status==="unit_unverified"||v.status==="no_recent_cost"||v.status==="cost_unverified")return {status:v.status};
 if(v.status!=="ready"||v.menu?.id!==id||typeof v.menu.name!=="string"||typeof v.menu.price!=="number"||
   typeof v.product_id!=="string"||v.sale_unit!=="un"||!v.evidence||typeof v.evidence.unit!=="string")return null;
 return v;
}

/** Mount only inside the verified owner's pilot. The RPC enforces that scope independently. */
export function RestaurantAiPriceAdviceReport({businessId,menuOptions,locale,initialMenuId="",proposal}:{businessId:string;menuOptions:MenuOption[];locale:AiLanguage;initialMenuId?:string;proposal?:PriceAdviceProposal}){
 const t=text[locale];
 const proposedTarget=proposal?.targetPercent==null?"":String(proposal.targetPercent);
 const proposedScenario=proposal?.hypotheticalXof==null?"":String(proposal.hypotheticalXof);
 const [selected,setSelected]=useState(initialMenuId),[target,setTarget]=useState(proposedTarget),[scenario,setScenario]=useState(proposedScenario);
 const [status,setStatus]=useState<VisibleStatus>("idle"),[result,setResult]=useState<Report|null>(null);
 const generation=useRef(0),pending=useRef(false);
 function clear(){generation.current++;pending.current=false;setResult(null);setStatus("idle");}
 const validSelection=(id:string,margin:string,hypothetical:string)=>menuOptions.some(m=>m.id===id)&&
  (!margin||/^(?:\d|[1-9]\d)$/u.test(margin))&&(!hypothetical||/^[1-9]\d{0,8}$/u.test(hypothetical));
 const valid=validSelection(selected,target,scenario);
 useEffect(()=>{
   clear();setSelected(initialMenuId);setTarget(proposedTarget);setScenario(proposedScenario);
   if(initialMenuId)void consult(initialMenuId,proposedTarget,proposedScenario);
   return ()=>{generation.current++;pending.current=false;};
 // The conversation's automatically selected literal item is supplied after the exact lookup.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[businessId,initialMenuId,proposedTarget,proposedScenario]);
 async function consult(id=selected,margin=target,hypothetical=scenario){
  if(pending.current||!validSelection(id,margin,hypothetical))return;
  const attempt=++generation.current;pending.current=true;setStatus("loading");setResult(null);
  try{
   const rpc=supabase.rpc.bind(supabase) as unknown as ReadRpc;
   const {data,error}=await rpc("itudoo_ai_price_advice_context",{p_business_id:businessId,p_menu_item_id:id});
   if(attempt!==generation.current)return;
   const resource=error?null:decode(data,id);
   if(!resource){setStatus("error");return;}
   if(resource.status!=="ready"){setStatus(resource.status);return;}
   const scenarios=restaurantMenuPriceScenarios(resource.menu,Date.now());
   if(hypothetical)scenarios.push({label:"hypothetical",priceXof:Number(hypothetical)});
   const analysis=analyzeRestaurantPrice({scenarios,productId:resource.product_id,saleUnit:resource.sale_unit,evidence:resource.evidence,
      targetMarginBps:margin?Number(margin)*100:undefined});
   if(!analysis.ok){setStatus("cost_unverified");return;}
   setResult({analysis,menu:resource.menu});setStatus("ready");
  }catch{if(attempt===generation.current)setStatus("error");}
  finally{if(attempt===generation.current)pending.current=false;}
 }
 const frac=new Intl.NumberFormat(locale,{maximumFractionDigits:4});
 const money=(n:string|number)=>frac.format(Number(n))+" CFA";
 const percent=(n:number)=>frac.format(n)+"%";
 return <section aria-label={t.title} lang={locale} className="max-w-xl space-y-3 text-sm">
   <h3 className="font-medium">{t.title}</h3>
   <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void consult();}}>
    <label>{t.select}<select className="block" value={selected} onChange={e=>{clear();setSelected(e.target.value);}} required>
      <option value="">{t.choose}</option>
      {menuOptions.map(m=><option value={m.id} key={m.id}>{m.name} · {money(m.price)}{menuOptions.some(x=>x.id!==m.id&&x.name===m.name&&x.price===m.price)?" · "+m.id.slice(-8):""}</option>)}
    </select></label>
    <label>{t.target}<input className="block" inputMode="numeric" value={target} maxLength={2} onChange={e=>{clear();setTarget(e.target.value);}}/></label>
    <label>{t.scenario}<input className="block" inputMode="numeric" value={scenario} maxLength={9} onChange={e=>{clear();setScenario(e.target.value);}}/></label>
    <Button type="submit" disabled={!valid||status==="loading"}>{t.check}</Button>
   </form>
   {status==="loading"&&<p role="status">{t.loading}</p>}
   {status!=="idle"&&status!=="loading"&&status!=="ready"&&<p role="status">{t[status]}</p>}
   {result&&<article aria-live="polite" className="space-y-2">
     <p className="font-medium">{result.menu.name}</p>
     <p>{t.evidence}: <time dateTime={result.analysis.evidence.date}>{result.analysis.evidence.date}</time>
       {" · "}{money(result.analysis.evidence.subtotalXof)} / {result.analysis.evidence.quantity} {t.quantity}</p>
     <p>{t.cost}: {result.analysis.unitCostXof.approximate?"≈ ":""}{money(result.analysis.unitCostXof.value)}</p>
     <ul className="space-y-1">{result.analysis.scenarios.map(row=><li key={row.label}>
       {row.label==="base"?t.base:row.label==="hypothetical"?t.hypothetical:t.actual}: <strong>{money(row.priceXof)}</strong>
       <div>{t.gross}: {row.grossProfitXof.approximate?"≈ ":""}{money(row.grossProfitXof.value)}
       {" · "}{t.margin}: {percent(row.marginPercent)}{" · "}{t.markup}: {percent(row.markupPercent)}</div>
     </li>)}</ul>
     {result.analysis.minimumFinalPriceXof!==null&&<p>{t.min}: <strong>{money(result.analysis.minimumFinalPriceXof)}</strong></p>}
     <p>{t.note}</p>
   </article>}
 </section>;
}

const catalogueText={
 pt:{search:"Procurar artigo no menu",none:"Não encontrei o nome exato. Seleciona um artigo para verificar o preço.",failed:"Não foi possível consultar o menu."},
 fr:{search:"Rechercher un article du menu",none:"Nom exact introuvable. Sélectionne un article pour vérifier le prix.",failed:"Impossible de consulter le menu."},
 en:{search:"Find a menu item",none:"Exact name not found. Select an item to check the price.",failed:"Couldn’t load the menu."},
} as const;
const escapeLike=(value:string)=>value.replace(/[\\%_]/g,"\\$&");
function menuOptions(value:unknown):MenuOption[]{
 return Array.isArray(value)?value.filter((row):row is MenuOption=>row&&typeof row.id==="string"&&
   typeof row.name==="string"&&typeof row.price==="number"):[];
}
/** Never gives the provider catalogue IDs/costs; quotes prepare a read-only view. */
export function AiPriceAdviceConversationCard({businessId,proposal,locale}:{businessId:string;proposal:PriceAdviceProposal;locale:AiLanguage}){
 const t=catalogueText[locale];
 const [search,setSearch]=useState(""),[result,setResult]=useState<{rows:MenuOption[];exactId?:string;fallback?:boolean}|null>(null);
 const [error,setError]=useState(false);
 useEffect(()=>{
  let alive=true; setResult(null);setError(false);
  const prioritizeLiteral=!search&&proposal.menuName?.trim();
  const dbq=()=>supabase.from("menu_items").select("id,name,price").eq("business_id",businessId);
  void (async()=>{
    try{
     if(prioritizeLiteral){
      const q=await dbq().ilike("name",escapeLike(prioritizeLiteral)).limit(2);
      if(!alive)return;
      if(q.error){setError(true);return;}
      const rows=menuOptions(q.data);
      const matches=rows.filter(row=>row.name.trim().normalize("NFC").toLowerCase()===prioritizeLiteral.toLowerCase());
      if(rows.length===1&&matches.length===1){setResult({rows,exactId:matches[0].id});return;}
     }
     let q=dbq().order("name").order("id");
     if(search.trim())q=q.ilike("name","%"+escapeLike(search.trim())+"%");
     const s=await q.limit(60);
     if(!alive)return;
     if(s.error){setError(true);return;}
     setResult({rows:menuOptions(s.data),fallback:Boolean(prioritizeLiteral)});
    }catch{if(alive)setError(true);}
  })();
  return ()=>{alive=false;};
 },[businessId,proposal.menuName,search]);
 return <section className="max-w-xl space-y-2 text-sm">
  <label>{t.search}<input className="block" value={search} onChange={e=>{setResult(null);setSearch(e.target.value);}} maxLength={120}/></label>
  {error?<p role="status">{t.failed}</p>:!result?<p role="status">{text[locale].loading}</p>:<>
   {result.fallback&&<p>{t.none}</p>}
   <RestaurantAiPriceAdviceReport key={businessId+":"+(result.exactId??search)} businessId={businessId} locale={locale}
    menuOptions={result.rows} initialMenuId={result.exactId} proposal={proposal}/>
  </>}
 </section>;
}
