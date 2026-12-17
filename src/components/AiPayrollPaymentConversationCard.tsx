import {useEffect,useState} from "react";
import {supabase} from "@/integrations/supabase/client";
import {formatCFA} from "@/lib/format";
import type {AiLanguage} from "@/lib/itudoo-ai-pilot-locale";
import {RestaurantAiPayrollPaymentReview} from "./RestaurantAiPayrollPaymentReview";

const words={
 pt:{title:"Preparar registo de pagamento de salário", choose:"Escolhe o funcionário", empty:"Não há salários pendentes neste mês.",
     hint:"Escolhe a pessoa que já recebeu. A consulta não regista pagamentos.", ambiguous:"Nome repetido. Revê o funcionário no painel de salários.",
     overflow:"A mostrar os primeiros 50. Para os restantes, usa o painel de salários.",fail:"Não foi possível consultar os salários para confirmação.", loading:"A consultar…"},
 fr:{title:"Préparer l’enregistrement d’un paiement de salaire", choose:"Choisis le salarié", empty:"Aucun solde de salaire en attente ce mois.",
     hint:"Choisis la personne qui a déjà été payée. Cette consultation n’enregistre rien.", ambiguous:"Nom en double. Vérifie le salarié dans le panneau des salaires.",
     overflow:"Les 50 premiers sont affichés. Utilise le panneau des salaires pour les autres.",fail:"Impossible de consulter les salaires à confirmer.",loading:"Consultation…"},
 en:{title:"Prepare a salary payment record",choose:"Choose the employee",empty:"No outstanding salaries for this month.",
     hint:"Choose the person you already paid. This lookup does not record any payment.",ambiguous:"Duplicate name. Check the employee in the payroll panel.",
     overflow:"Showing the first 50. Use the payroll panel for the rest.",fail:"Couldn’t look up salaries for confirmation.",loading:"Checking…"},
} as const;
type Choice={employee_id:string;name:string;balance:number;ambiguous:boolean};
type Choices={pending_count:number; rows:Choice[]};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function parsed(value:unknown,month:string):Choices|null{
 if(!value||typeof value!=="object")return null;
 const r=value as {month?:unknown;pending_count?:unknown;rows?:unknown};
 if(r.month!==month+"-01"||typeof r.pending_count!=="number"||!Number.isSafeInteger(r.pending_count)||
   r.pending_count<0||!Array.isArray(r.rows)||r.rows.length!==Math.min(r.pending_count,50)||
   r.rows.some(x=>!x||typeof x.employee_id!=="string"||!uuid.test(x.employee_id)||typeof x.name!=="string"||
     !Number.isSafeInteger(x.balance)||x.balance<=0||typeof x.ambiguous!=="boolean"))return null;
 return {pending_count:r.pending_count,rows:r.rows};
}
export function AiPayrollPaymentConversationCard({businessId,day,month,locale}:{
 businessId:string;day:string;month:string;locale:AiLanguage;
}) {
 const t=words[locale];
 const [choices,setChoices]=useState<Choices|null>(null),[employee,setEmployee]=useState("");
 const [failed,setFailed]=useState(false);
 const valid=/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&month===day.slice(0,7);
 useEffect(()=>{
   let current=true;
   setChoices(null);setEmployee("");setFailed(false);
   if(!valid){setFailed(true);return;}
   void (async()=>{
     try{
       const r=await supabase.rpc("itudoo_ai_payroll_payment_choices",{p_business_id:businessId,p_month:month+"-01"});
       const data=r.error?null:parsed(r.data,month);
       if(current){if(data)setChoices(data);else setFailed(true);}
     }catch{if(current)setFailed(true);}
   })();
   return ()=>{current=false;};
 },[businessId,month,valid]);
 const selected=choices?.rows.find(x=>x.employee_id===employee&&!x.ambiguous);
 return <section className="max-w-xl space-y-2 text-sm" aria-label={t.title} lang={locale}>
   <h3 className="font-semibold">{t.title} · <time dateTime={month}>{month}</time></h3>
   {failed?<p role="alert">{t.fail}</p>:!choices?<p role="status">{t.loading}</p>:choices.pending_count===0?<p>{t.empty}</p>:<>
    <p>{t.hint}</p>
    <label>{t.choose}<select className="mt-1 block max-w-full rounded-md border bg-background p-2" value={employee} onChange={e=>setEmployee(e.target.value)}>
     <option value="">{t.choose}</option>
     {choices.rows.map(x=><option key={x.employee_id} value={x.employee_id} disabled={x.ambiguous}>{x.name} · {formatCFA(x.balance)}</option>)}
    </select></label>
    {choices.rows.some(x=>x.ambiguous)&&<p>{t.ambiguous}</p>}
    {choices.rows.length<choices.pending_count&&<p>{t.overflow}</p>}
    {selected&&<RestaurantAiPayrollPaymentReview businessId={businessId} day={day} locale={locale}
     draft={{employeeId:selected.employee_id,employeeName:selected.name,month,expectedBalance:selected.balance}}/>}
   </>}
 </section>;
}
