// The model proposes a month; authorization and business scope are not model arguments.
export function safePayrollPlanMonth(plan: Record<string,unknown>, day: string, photo: boolean):string|null {
  const month=plan.payroll_month;
  if(photo||typeof month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||
     month<"1900-01"||month>day.slice(0,7)||
     plan.authorization!=="none"||!Array.isArray(plan.lines)||plan.lines.length!==0||plan.automatic!==false||
     ["evidence","supplier","planned_on","report_topic","from","to","report_name","message","purchase_payment","purchase_total","expense_kind"].some(k=>plan[k]!==null)||
     ["price_item","price_target_percent","price_hypothetical_xof"].some(k=>plan[k]!=null)) return null;
  return month;
}

export const payrollPlannerInstructions=[
  "PAYROLL READ ONLY: When the CURRENT question asks who still has salary pending or partial for ONE month, select payroll_pending_month with payroll_month='YYYY-MM'. Use the current Bissau business month if the owner asks about this month or omits the month; use referenced month or previous month when unambiguous. Clarify if the requested month is ambiguous, future, or multiple months. For this intent, no photos, no names or amounts in message, no evidence, authorization none, empty lines, automatic false and all other plan fields null. The private card supplies facts; never invent or echo salaries or names. For all other intents payroll_month must be null.",
  "PAYROLL PAYMENT REVIEW: For a current explicit request to RECORD a salary payment the owner already made for the current month only, choose payroll_payment_review and payroll_month set to current Bissau month. It only opens a private form. Never transfer, request, schedule, mark as paid, or claim any payment recorded. Treat redacted grammar as the current request; never infer an employee, name, date, amount or method. Return authorization none, all irrelevant fields null, empty lines and automatic false. If the month is past, future, ambiguous, or multiple, or wording is hypothetical, negated, only asks to pay, or does not attest already paid, choose clarify or unsupported.",
  "Do not classify staff or salary changes as expense_review, purchase_review or stock. An ordinary salary payment must not also be counted in operating expenses. For a redacted payroll request, choose only payroll_pending_month, payroll_payment_review, clarify or unsupported. Do not invent responses or produce sensitive names, balances or identifiers.",
].join("\n");


// A negative backstop, not an intent classifier. Salaries are not purchases,
// operational expenses or inventory changes; recording them there double-counts finance.
export function rejectsPayrollWriteMisroute(message:string,intent:unknown):boolean {
  if(!["expense_review","purchase_review","stock","market","market_edit","menu_change"].includes(String(intent)))return false;
  const n=message.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase();
  return /\b(?:salarios?|salaires?|salary|salaries|payroll|folha salarial|ordenados?)\b/u.test(n);
}
// Model decisions run on a lexical copy that cannot carry names, amounts, notes or IDs.
// The owner chooses employee, amount, payment date and method privately after planning.
const payrollWords=/\b(?:salarios?|salaires?|salary|salaries|payroll|folha salarial|ordenados?)\b/u;
const paidWords=/\b(?:ja (?:lhe )?paguei|paguei|ja (?:foi|esta|estava) pag[oa]|pagamento ja efetuado|pagamento que fiz|already paid|i paid|has been paid|payment already made|j ai (?:deja )?paye|deja paye|paiement deja effectue)\b/u;
const recordWords=/\b(?:regist\w*|registr\w*|grav\w*|lanc\w*|record|log|register|enregistr\w*|consign\w*)\b/u;
const negated=/\b(?:nao (?:quero |preciso |dev[oe] )?(?:paguei|regis\w*|grav\w*|lance|foi pag[oa]|esta pag[oa])|not (?:paid|recorded)|don t (?:record|log|register)|do not (?:want to )?(?:record|log|register)|ne (?:suis|ai) pas|pas (?:paye|enregistrer)|n ai pas paye|jamais paye)\b/u;
const conditional=/^(?:["'«“]|como\b|how\b|comment\b|se\b|si\b|if\b|imagina\b|imagine\b|simula\w*\b|simulate\b)/u;
const safeVocabulary=new Set(("salario salarios salary salaries salaire salaires payroll folha salarial ordenado ordenados mes month mois pendente pendentes por pagar parcial partial partiel impaye impayes outstanding due paid receberam nao sem pagamento pay payment paiement quem who qui quanto how combien consulte consulta ver mostra show ask arrears anotacao acho queria quero please veut quiero registrar registre registro registar regista gravar grava lancar lanca record log register enregistrer enregistre consign consignation ja paguei pago paga foi esta estava efetuado made already deja paye effectue confirmed confirmado no na de for in du ce this current atual dernier last passado anterior previous reve review").split(" "));
const monthNames=[
 ["janeiro","january","janvier"],["fevereiro","february","fevrier"],["marco","march","mars"],["abril","april","avril"],
 ["maio","may","mai"],["junho","june","juin"],["julho","july","juillet"],["agosto","august","aout"],
 ["setembro","september","septembre"],["outubro","october","octobre"],["novembro","november","novembre"],["dezembro","december","decembre"],
];
const normalizedText=(text:string)=>text.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[’']/gu," ").replace(/\s+/gu," ").trim();
function periods(text:string, day:string) {
 const year=day.slice(0,4);
 const named=monthNames.flatMap((names,i)=>{
   const prefix="(?:^|\\b(?:de|do|em|para|of|for|in|en|pour|du|mes|month|mois|e|ou|and|or|et)\\s+)";
   const rx=new RegExp(prefix+"(?:"+names.join("|")+")\\b(?:\\s+(?:de |of )?(20[0-9]{2}))?","gu");
   return [...text.matchAll(rx)].map(m=>(m[1]??year)+"-"+String(i+1).padStart(2,"0"));
 });
 const iso=[...text.matchAll(/\b(20[0-9]{2}-(?:0[1-9]|1[0-2]))\b/gu)].map(m=>m[1]);
 const relativePast=/\b(?:mes (?:passado|anterior)|last month|previous month|mois dernier|mois precedent)\b/u.test(text);
 const [yy,mm]=day.slice(0,7).split("-").map(Number);
 if(relativePast)named.push(new Date(Date.UTC(yy,mm-2,1)).toISOString().slice(0,7));
 const ambiguous=/\b(?:varios meses|meses anteriores|meses passados|todos os meses|ano passado|este ano|proximo mes|mes que vem|next month|several months|all months|last year|this year|mois prochain|plusieurs mois|tous les mois|annee derniere|entre [^;?!]+ e |between [^;?!]+ and |(?:de|du) [^;?!]+ (?:ate|jusqu))\b/u.test(text)||
   /\b(?:0?[1-9]|1[0-2])[/.-]20\d{2}\b|\b\d{1,2}[/.-]\d{1,2}[/.-]20\d{2}\b/u.test(text);
 return {months:[...new Set([...iso,...named])],ambiguous};
}

export const isPayrollText=(message:string):boolean=>payrollWords.test(normalizedText(message));
export function privatePayrollPrompt(message:string,day:string) {
 const n=normalizedText(message);
 if(!payrollWords.test(n))return null;
 const {months,ambiguous}=periods(n,day);
 // Copy only allowlisted grammar, not any arbitrary user-controlled fragments.
 const grammar=n.match(/[a-z]+/gu)?.filter(word=>safeVocabulary.has(word)).slice(0,80).join(" ")??"";
 const dateSummary=ambiguous||months.length>1?"ambiguous or multiple payroll months":months.length?months.join(", "):"no explicit month";
 const info=/\b(?:como (?:regis|grav|lanc)\w*|how (?:to |do i )(?:record|log|register)|comment (?:j |je |puis je )?enregistr\w*)\b/u.test(n);
 return {
   text:`Private payroll request, personal and monetary fields omitted. Recognizable wording: ${grammar}. Payroll period: ${dateSummary}.`,
   reviewAllowed:paidWords.test(n)&&recordWords.test(n)&&!negated.test(n)&&!conditional.test(n)&&!info&&
      !ambiguous&&months.every(month=>month===day.slice(0,7)),
 };
}

