export type PriceAdviceProposal={menuName:string|null;targetPercent:number|null;hypotheticalXof:number|null};
export const priceAdvicePlannerInstructions=[
 "PRICE ADVICE READ ONLY: For a current explicit request to calculate/compare/suggest a selling price, unit margin, or hypothetical sale price, use price_advice (authorization none, lines [], automatic false). This opens a private read-only breakdown and never changes a price or menu.",
 "Use price_item only for an exact literal item named in the current message including accents and spelling; use null to open the owner's selector instead. Never infer catalogue IDs or cost, or use old names/amounts as current evidence.",
 "Use price_target_percent only for an explicit target gross margin (integer 0–99); do not assume one. Use price_hypothetical_xof only for a stated hypothetical selling price explicitly marked CFA/XOF/FCFA. A discount percentage is not a margin target. Use null for absent or ambiguous fields.",
 "Example: 'Sugere um preço para Água com margem de 40% e compara com 425 CFA' => price_advice, price_item 'Água', price_target_percent 40, price_hypothetical_xof 425. A request to actually change one public menu price is menu_change and uses a different review.",
].join("\n");
export function safePriceAdviceProposal(plan:Record<string,unknown>,message:string,photo:boolean):PriceAdviceProposal|null{
 if(photo||!message.trim()||plan.authorization!=="none"||!Array.isArray(plan.lines)||plan.lines.length||
  plan.automatic!==false||["supplier","planned_on","report_topic","report_name","from","to","purchase_payment","purchase_total","expense_kind","payroll_month"]
    .some(k=>plan[k]!=null))return null;
 const current=message.normalize("NFC");
 const item=typeof plan.price_item==="string"?plan.price_item.trim().normalize("NFC"):"";
 const escaped=item.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
 const menuName=item.length>=1&&item.length<=120&&!/[\p{C}]/u.test(item)&&
  RegExp("(?<![\\p{L}\\p{N}])"+escaped+"(?![\\p{L}\\p{N}])","iu").test(current)?item:null;
 const normalized=current.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
 const targets=[...normalized.matchAll(/\b(?:margem|margin|marge)(?:\s+(?:bruta|brute|target|alvo|pretendida|souhaitee|de|of|a|is|at|targeting)){0,4}\s*[:=]?\s*(\d{1,2})\s*%/gu)].map(m=>Number(m[1]));
 const targetPercent=typeof plan.price_target_percent==="number"&&targets.length===1&&targets[0]===plan.price_target_percent?
  plan.price_target_percent:null;
 const prices=[...normalized.matchAll(/(?<![\d.,-])((?:\d{1,3}(?:[ .\u00a0\u202f]\d{3}){1,2}|\d{1,9}))\s*(?:fcfa|xof|cfa)\b/gu)].map(m=>Number(m[1].replace(/[ .\s]/gu,"")));
 const hypotheticalXof=typeof plan.price_hypothetical_xof==="number"&&prices.length===1&&prices[0]===plan.price_hypothetical_xof&&prices[0]>0?
  plan.price_hypothetical_xof:null;
 return {menuName,targetPercent,hypotheticalXof};
}
