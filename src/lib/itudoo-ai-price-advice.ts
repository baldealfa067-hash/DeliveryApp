import { getMenuPrice, type PromotionFields } from "./menuPromotions";

/** Construct only from a scoped, recorded purchase line, never from model output. */
export type PriceCostEvidence = {
  purchaseId: string;
  productId: string;
  date: string;
  unit: string;
  quantity: string | number;
  subtotalXof: number;
};
type PriceAdviceInput = {
  /** Resolve using the persisted product/menu link, not a matched display name. */
  productId: string;
  /** Explicit purchase unit for one sale, verified by the business, not inferred from the name. */
  saleUnit: string | null;
  scenarios: ReadonlyArray<{label:string;priceXof:number}>;
  evidence: PriceCostEvidence | null;
  /** 4000 means 40% gross margin; no target is assumed. */
  targetMarginBps?: number;
};
const XOF_LIMIT = 999_999_999;
const unitKey = (s:string|null) => s?.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu," ") || null;
const safeXof = (n:number) => Number.isSafeInteger(n) && n >= 1 && n <= XOF_LIMIT;
const validDay = (s:string) => /^\d{4}-\d{2}-\d{2}$/u.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
function quantityMills(input:string|number) {
 const str = String(input);
 if(!/^\d{1,9}(?:\.\d{1,3})?$/u.test(str))return null;
 const [whole,fraction=""]=str.split(".");
 const mills=BigInt(whole)*1000n+BigInt(fraction.padEnd(3,"0"));
 return mills>0n?mills:null;
}
function roundedRatio(n:bigint,d:bigint,scale:bigint) {
 const abs = n < 0n ? -n : n;
 const rounded = (abs*scale*2n+d)/(2n*d);
 return n<0n?-rounded:rounded;
}
/** Decimal text for display only; the ratios and target use unrounded cost. */
function decimal(n:bigint,d:bigint) {
 const scaled=roundedRatio(n,d,10000n),abs=scaled<0n?-scaled:scaled;
 const fraction=String(abs%10000n).padStart(4,"0").replace(/0+$/u,"");
 return {value:(scaled<0n?"-":"")+String(abs/10000n)+(fraction?"."+fraction:""),approximate:(n*10000n)%d!==0n};
}
function failure(reason:"missing_cost"|"unverified_cost"|"product_mismatch"|"unit_unknown"|"unit_mismatch"|"invalid_price"|"invalid_target"|"target_exceeds_limit") {
 return {ok:false as const,reason};
}
export function analyzeRestaurantPrice(input:PriceAdviceInput) {
 const {evidence,productId,saleUnit,scenarios,targetMarginBps}=input;
 if(!evidence)return failure("missing_cost");
 if(!evidence.purchaseId || !validDay(evidence.date) || !safeXof(evidence.subtotalXof))return failure("unverified_cost");
 if(!productId || evidence.productId!==productId)return failure("product_mismatch");
 const sourceUnit=unitKey(evidence.unit),verifiedSaleUnit=unitKey(saleUnit);
 if(!sourceUnit || !verifiedSaleUnit)return failure("unit_unknown");
 if(sourceUnit!==verifiedSaleUnit)return failure("unit_mismatch");
 const quantity=quantityMills(evidence.quantity);
 if(quantity===null)return failure("unverified_cost");
 if(scenarios.length===0 || scenarios.length>8 || scenarios.some(s=>!s.label.trim()||!safeXof(s.priceXof)))return failure("invalid_price");
 if(targetMarginBps!==undefined &&
    !(Number.isInteger(targetMarginBps) && targetMarginBps>=0 && targetMarginBps<=9900))return failure("invalid_target");

 const costNumerator=BigInt(evidence.subtotalXof)*1000n;
 const resultScenarios=scenarios.map(({label,priceXof})=>{
   const revenue=BigInt(priceXof)*quantity;
   const gain=revenue-costNumerator;
   return {label,priceXof,grossProfitXof:decimal(gain,quantity),
     marginPercent:Number(roundedRatio(gain,revenue,10000n))/100,
     markupPercent:Number(roundedRatio(gain,costNumerator,10000n))/100,
     belowCost:gain<0n};
 });
 let minimumFinalPriceXof:number|null=null;
 if(targetMarginBps!==undefined){
   const numerator=costNumerator*10000n;
   const denom=quantity*(10000n-BigInt(targetMarginBps));
   const min=(numerator+denom-1n)/denom; // Round UP to meet requested margin at whole francs.
   if(min>BigInt(XOF_LIMIT))return failure("target_exceeds_limit");
   minimumFinalPriceXof=Number(min);
 }
 return {ok:true as const,currency:"XOF" as const,evidence,
   unitCostXof:decimal(costNumerator,quantity),scenarios:resultScenarios,
   targetMarginBps:targetMarginBps??null,minimumFinalPriceXof};
}

/** Actual web menu pricing uses the channel's canonical promo rounding. */
export function restaurantMenuPriceScenarios(item:PromotionFields, nowMs:number) {
 const list=[{label:"base",priceXof:item.price}];
 if(!Number.isFinite(nowMs)||!safeXof(item.price))return list;
 const effective=getMenuPrice(item,nowMs);
 if(effective!==item.price)list.push({label:"effective_public_menu",priceXof:effective});
 return list;
}
