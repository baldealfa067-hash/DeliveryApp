import {useRef,useState} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {supabase} from "@/integrations/supabase/client";
import {formatCFA} from "@/lib/format";
import type {AiLanguage} from "@/lib/itudoo-ai-pilot-locale";

export type PayrollPaymentDraft={employeeId:string;employeeName:string;month:string;expectedBalance:number};

const copy={
 pt:{title:"Confirmar registo de salário",date:"Data em que pagaste",amount:"Valor já pago em FCFA",method:"Como pagaste",choose:"Seleciona",
     cash:"Dinheiro",orange:"Orange Money",attest:"Confirmo que este pagamento já foi efetuado.",submit:"Registar pagamento já efetuado",
     current:"Este formulário só regista pagamentos do mês atual.",before:"Saldo antes",after:"Saldo após registar",
     working:"A registar…",recorded:"Pagamento registado. Nenhum dinheiro foi enviado.",stale:"O saldo ou a referência mudou. Fecha e volta a consultar o salário.",
     fail:"Não foi possível confirmar o registo. Podes repetir sem duplicar o pagamento.",denied:"Não tens acesso para registar este pagamento."},
 fr:{title:"Confirmer l’enregistrement du salaire",date:"Date du paiement effectué",amount:"Montant déjà payé en FCFA",method:"Mode de paiement",choose:"Choisir",
     cash:"Espèces",orange:"Orange Money",attest:"Je confirme que ce paiement a déjà été effectué.",submit:"Enregistrer le paiement effectué",
     current:"Ce formulaire enregistre uniquement les paiements du mois en cours.",before:"Solde avant",after:"Solde après enregistrement",
     working:"Enregistrement…",recorded:"Paiement enregistré. Aucun argent n’a été transféré.",stale:"Le solde ou la référence a changé. Ferme puis consulte de nouveau le salaire.",
     fail:"L’enregistrement n’a pas pu être confirmé. Tu peux réessayer sans doubler le paiement.",denied:"Tu n’as pas accès à l’enregistrement."},
 en:{title:"Confirm salary record",date:"Date you paid",amount:"Amount already paid in FCFA",method:"How you paid",choose:"Select",
     cash:"Cash",orange:"Orange Money",attest:"I confirm this payment has already been made.",submit:"Record payment already made",
     current:"This form only records payments for the current month.",before:"Balance before",after:"Balance after recording",
     working:"Recording…",recorded:"Payment recorded. No money was transferred.",stale:"The balance or reference changed. Close and check payroll again.",
     fail:"Couldn’t confirm the record. You can retry without duplicating the payment.",denied:"You don’t have access to record this payment."},
} as const;
const dueDay=(x:string):boolean=>{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;
 const time=Date.parse(x+"T00:00:00Z");
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===x;
};

type Props={businessId:string;day:string;locale:AiLanguage;draft:PayrollPaymentDraft};
export function RestaurantAiPayrollPaymentReview(props:Props) {
 const {businessId,draft}=props;
 return <PayrollPaymentForm key={JSON.stringify([businessId,draft.employeeId,draft.month,draft.expectedBalance])} {...props}/>;
}
function PayrollPaymentForm({businessId,day,locale,draft}:Props) {
 const t=copy[locale];
 const [paidOn,setPaidOn]=useState(""),[amount,setAmount]=useState(""),[method,setMethod]=useState("");
 const [attest,setAttest]=useState(false),[busy,setBusy]=useState(false);
 const [issue,setIssue]=useState<"fail"|"stale"|"denied"|null>(null);
 const [recorded,setRecorded]=useState<number|null>(null);
 const pending=useRef<{fingerprint:string;id:string}|null>(null),locked=useRef(false);
 const validMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(draft.month)&&draft.month===day.slice(0,7);
 const value=/^\d{1,13}$/.test(amount)?Number(amount):NaN;
 const canReview=validMonth&&dueDay(paidOn)&&paidOn>=draft.month+"-01"&&paidOn<=day&&
  Number.isSafeInteger(draft.expectedBalance)&&draft.expectedBalance<=9999999999999&&
  Number.isSafeInteger(value)&&value>0&&value<=draft.expectedBalance&&(method==="cash"||method==="orange_money");
 async function confirm() {
  if(!canReview||!attest||locked.current||recorded!==null||issue==="stale"||issue==="denied")return;
  locked.current=true;setBusy(true);setIssue(null);
  const args={p_business_id:businessId,p_employee_id:draft.employeeId,p_month:draft.month+"-01",
   p_paid_on:paidOn,p_amount:value,p_method:method,p_expected_balance:draft.expectedBalance,p_already_paid:true};
  const fingerprint=JSON.stringify(args);
  const id=pending.current?.fingerprint===fingerprint?pending.current.id:crypto.randomUUID();
  pending.current={fingerprint,id};
  try{
   const {data,error}=await supabase.rpc("itudoo_ai_record_payroll_payment",{...args,p_request_id:id});
   if(error){setIssue(error.code==="PT409"?"stale":error.code==="42501"?"denied":"fail");return;}
   const response=data as {status?:unknown;id?:unknown;balance_after_recording?:unknown}|null;
   if(response?.status!=="recorded"||response.id!==id||response.balance_after_recording!==draft.expectedBalance-value){
     setIssue("fail");return;
   }
   setRecorded(response.balance_after_recording);
  }catch{setIssue("fail");}finally{locked.current=false;setBusy(false);}
 }
 return <section className="max-w-xl space-y-2" aria-label={t.title}>
   <h3 className="font-semibold">{t.title} · {draft.employeeName} · <time dateTime={draft.month}>{draft.month}</time></h3>
   <p>{t.before}: {formatCFA(draft.expectedBalance)}</p>
   {!validMonth?<p role="alert">{t.current}</p>:recorded!==null?<p role="status">{t.recorded} {t.after}: {formatCFA(recorded)}</p>:
      <form className="space-y-2" onSubmit={(event)=>{event.preventDefault();void confirm();}}>
       <fieldset disabled={busy||issue==="stale"||issue==="denied"} className="space-y-2">
        <label className="block text-sm">{t.date}<Input type="date" min={draft.month+"-01"} max={day} value={paidOn} onChange={e=>{setPaidOn(e.target.value);setAttest(false);}}/></label>
        <label className="block text-sm">{t.amount}<Input inputMode="numeric" maxLength={13} value={amount} onChange={e=>{setAmount(e.target.value);setAttest(false);}}/></label>
        <label className="block text-sm">{t.method}<select className="ml-2 rounded-md border bg-background p-2" value={method} onChange={e=>{setMethod(e.target.value);setAttest(false);}}>
          <option value="">{t.choose}</option><option value="cash">{t.cash}</option><option value="orange_money">{t.orange}</option>
        </select></label>
        {canReview&&<p>{t.after}: {formatCFA(draft.expectedBalance-value)}</p>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={attest} onChange={e=>setAttest(e.target.checked)}/>{t.attest}</label>
        <Button type="submit" disabled={!canReview||!attest||busy}>{busy?t.working:t.submit}</Button>
       </fieldset>
       {issue&&<p role="alert">{t[issue]}</p>}
      </form>}
 </section>;
}
