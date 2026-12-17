import type { Draft } from "../../supabase/functions/_shared/itudoo-ai-ledger-draft";

type Row = Draft["lines"][number];
type Named = { id:string; name:string };
export type PurchaseProduct = Named & { unit:string; purchase_by_weight?:boolean; spending_category?:string|null };
export type PurchaseNewProduct = { id:string; name:string;unit:string;kind:"ingredient"|"resale"|"consumable"|""; track_inventory:boolean };
export type PurchaseReviewRow = { newProduct?:PurchaseNewProduct; sku:string; sourceName:string; unit:string; quantity:string; weight:string; total:string };
export type PurchaseMethod = "cash"|"orange_money"|"unpaid";
export type PurchaseReview = { date:string; supplier:string; method:PurchaseMethod|""; amount:string; rows:PurchaseReviewRow[] };

const folded=(value:string)=>value.normalize("NFD").replace(/\p{Diacritic}/gu,"").replace(/\s+/g," ").trim().toLowerCase();
export function matchPurchaseName<T extends Named>(name:string,items:T[]):T|undefined {
 const key=folded(name);
 if(!key)return undefined;
 const matches=items.filter(x=>folded(x.name)===key);
 return matches.length===1?matches[0]:undefined;
}
// These aliases only label the same unit; they never convert quantities.
const directUnits:Readonly<Record<string,string>> = {un:"unit",uni:"unit",unit:"unit",units:"unit",unidade:"unit",unidades:"unit",piece:"unit",pieces:"unit",
 kg:"kg",quilo:"kg",quilos:"kg",kilogram:"kg",kilograms:"kg",kilogramme:"kg",kilogrammes:"kg",
 g:"g",grama:"g",gramas:"g",gramme:"g",grammes:"g",
 l:"l",litro:"l",litros:"l",litre:"l",litres:"l",ml:"ml"};
const unitKey=(unit:string)=>{const key=folded(unit);return Object.prototype.hasOwnProperty.call(directUnits,key)?directUnits[key]:key;};
const valueText=(unknown:unknown)=>typeof unknown==="number"&&Number.isFinite(unknown)&&unknown>=0?String(unknown):"";
export function initialPurchaseReview(draft:Draft,products:PurchaseProduct[],suppliers:Named[]):PurchaseReview {
 const rows=(draft.lines.length?draft.lines:[{name:"",unit:null,quantity:null,total:null}]).map((item:Row)=>{
   const sourceName=typeof item.name==="string"?item.name.slice(0,120):"";
   const product=matchPurchaseName(sourceName,products);
   const extractedUnit=typeof item.unit==="string"?item.unit.slice(0,30):"";
   const unitMatches=product&&extractedUnit&&unitKey(product.unit)===unitKey(extractedUnit);
   const weight=product?.purchase_by_weight&&unitKey(extractedUnit)==="kg"?valueText(item.quantity):"";
   return {sku:product?.id??"",sourceName,unit:extractedUnit,
     quantity:unitMatches?valueText(item.quantity):"",weight,total:valueText(item.total)};
 });
 return {date:draft.date??"",supplier:matchPurchaseName(typeof draft.supplier==="string"?draft.supplier:"",suppliers)?.id??"",
   method:draft.payment==="cash"||draft.payment==="orange_money"||draft.payment==="unpaid"?draft.payment:"",
   amount:valueText(draft.amount),rows};
}
const quantityOk=(value:string)=>/^\d{1,6}(?:\.\d{1,3})?$/.test(value)&&Number(value)>0&&Number(value)<=999999;
const moneyOk=(value:string)=>/^\d{1,8}$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)<=99999999;
const dateOk=(value:string,today:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value&&value<=today;
export function checkedPurchase(review:PurchaseReview,products:PurchaseProduct[],suppliers:Named[],today:string,requireDocumentTotal=false) {
 if(!dateOk(review.date,today))return {error:"date"} as const;
 if(!suppliers.some(s=>s.id===review.supplier))return {error:"supplier"} as const;
 if(!["cash","orange_money","unpaid"].includes(review.method))return {error:"payment"} as const;
 if(!review.rows.length||review.rows.length>30)return {error:"lines"} as const;
 const lines=[];
 const newProducts:(Omit<PurchaseNewProduct,"kind">&{kind:"ingredient"|"resale"|"consumable"})[]=[];
 const newNames=new Set<string>();
 for(const item of review.rows){
   const create=item.newProduct;
   const existing=products.find(p=>p.id===item.sku);
   let product:PurchaseProduct|undefined=existing;
   if(create){
     const name=create.name.trim(),unit=create.unit.trim(),key=folded(name);
     if(existing||!name||name.length>120||!unit||unit.length>30||!create.kind||
        newNames.has(key)||newProducts.length>=10||products.some(p=>folded(p.name)===key))return {error:"new_product"} as const;
     newNames.add(key);
     newProducts.push({...create,name,unit,kind:create.kind});
     product={id:create.id,name,unit};
   }
   if(!product||!quantityOk(item.quantity)||!moneyOk(item.total)||Number(item.total)/Number(item.quantity)>99999999)return {error:"lines"} as const;
   if((product.purchase_by_weight||unitKey(product.unit)==="unit")&&!Number.isInteger(Number(item.quantity)))return {error:"lines"} as const;
   if(product.purchase_by_weight&&!quantityOk(item.weight))return {error:"lines"} as const;
   lines.push({product_id:product.id,quantity:Number(item.quantity),line_total:Number(item.total),category:product.spending_category??null,
     ...(product.purchase_by_weight?{purchase_weight_kg:Number(item.weight)}:{})});
 }
 const total=lines.reduce((sum,l)=>sum+l.line_total,0);
 if(requireDocumentTotal&&review.amount==="")return {error:"document_total"} as const;
 if(!Number.isSafeInteger(total)||total<=0||(review.amount!==""&&(!/^\d+$/.test(review.amount)||Number(review.amount)!==total)))return {error:"total"} as const;
 return {lines,total,newProducts} as const;
}
