import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";
import type { AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

const words = {
  pt: {title:"Salários pendentes no sistema", month:"Mês dos salários", lookup:"Consultar salários pendentes",
    busy:"A consultar…", empty:"Não há saldos de salário pendentes para este mês.", failure:"Não foi possível consultar os salários. Tenta novamente.",
    unpaid:"Sem pagamento registado", partial:"Pagamento parcial", extra:"A mostrar os primeiros 50.", pending:"Pendentes"},
  fr: {title:"Soldes de salaires dans le système", month:"Mois des salaires", lookup:"Consulter les salaires en attente",
    busy:"Consultation…", empty:"Aucun solde de salaire en attente pour ce mois.", failure:"Impossible de consulter les salaires. Réessaie.",
    unpaid:"Aucun paiement enregistré", partial:"Paiement partiel", extra:"Les 50 premiers sont affichés.", pending:"En attente"},
  en: {title:"Outstanding payroll in the system", month:"Payroll month", lookup:"Check outstanding payroll",
    busy:"Checking…", empty:"No outstanding payroll balances for this month.", failure:"Couldn’t check payroll. Try again.",
    unpaid:"No payment recorded", partial:"Partial payment", extra:"Showing the first 50.", pending:"Outstanding"},
} as const;

type PayrollRow = {employee_id:string; name:string; state:"unpaid"|"partial"; balance:number};
type PayrollReport = {month:string; pending_count:number; rows:PayrollRow[]};

function readPayroll(value:unknown, selectedMonth:string):PayrollReport|null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<PayrollReport>;
  if (v.month !== selectedMonth || typeof v.pending_count !== "number" ||
      !Number.isSafeInteger(v.pending_count) || v.pending_count < 0 || !Array.isArray(v.rows) ||
      v.rows.length !== Math.min(50,v.pending_count)) return null;
  for (const row of v.rows) {
    if (!row || typeof row.employee_id !== "string" || typeof row.name !== "string" ||
        !Number.isSafeInteger(row.balance) || row.balance <= 0 ||
        (row.state !== "unpaid" && row.state !== "partial")) return null;
  }
  return {month:v.month,pending_count:v.pending_count,rows:v.rows};
}

export function RestaurantAiPayrollReport({businessId,day,locale}:{businessId:string;day:string;locale:AiLanguage}) {
  const t = words[locale];
  const [month, setMonth] = useState(day.slice(0,7));
  const [result, setResult] = useState<PayrollReport|null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= "1900-01" && month <= day.slice(0,7);
  async function load() {
    if (!valid || loading) return;
    const attempt = ++generation.current;
    const selected = month + "-01";
    setLoading(true); setResult(null); setError(false);
    try {
      const response = await supabase.rpc("itudoo_ai_payroll_pending_month",{p_business_id:businessId,p_month:selected});
      if (attempt !== generation.current) return;
      const report = response.error?null:readPayroll(response.data,selected);
      if (report) setResult(report);
      else setError(true);
    } catch {
      if (attempt === generation.current) setError(true);
    } finally {
      if (attempt === generation.current) setLoading(false);
    }
  }
  return <section className="mt-4 max-w-xl border-t pt-3" aria-label={t.title}>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event)=>{event.preventDefault();void load();}}>
      <label className="text-sm">{t.month}<Input type="month" value={month} min="1900-01" max={day.slice(0,7)} onChange={(event)=>{
        ++generation.current; setLoading(false); setResult(null); setError(false); setMonth(event.target.value);
      }}/></label>
      <Button type="submit" variant="outline" disabled={!valid||loading}>{t.lookup}</Button>
    </form>
    {loading&&<p role="status" className="mt-2">{t.busy}</p>}
    {error&&<p role="alert" className="mt-2">{t.failure}</p>}
    {result&&<PayrollRows report={result} locale={locale}/>}
  </section>;
}

function PayrollRows({report:result,locale}:{report:PayrollReport;locale:AiLanguage}) {
  const t=words[locale];
  return <div className="mt-2" aria-live="polite">
      {result.pending_count === 0 ? <p>{t.empty}</p> : <>
        <p><strong>{t.pending}: {result.pending_count}</strong></p>
        <ul className="mt-1 space-y-1">
          {result.rows.map((row)=><li key={row.employee_id} className="break-words">
            {row.name} · {t[row.state]} · {formatCFA(row.balance)}
          </li>)}
        </ul>
        {result.rows.length<result.pending_count&&<p>{t.extra}</p>}
      </>}
    </div>;
}

// Conversational results stay in this mounted private view only; these data bypass the planner/history.
export function AiPayrollConversationCard({businessId,day,month,locale}:{businessId:string;day:string;month:string;locale:AiLanguage}) {
  const t=words[locale];
  const [state,setState]=useState<{status:"loading"|"error"|"ready";report?:PayrollReport}>({status:"loading"});
  useEffect(()=>{
    let current=true;
    const selected=month+"-01";
    setState({status:"loading"});
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month < "1900-01"||month>day.slice(0,7)){
      setState({status:"error"});return;
    }
    void (async()=>{
      try{
        const r=await supabase.rpc("itudoo_ai_payroll_pending_month",{p_business_id:businessId,p_month:selected});
        const report=r.error?null:readPayroll(r.data,selected);
        if(current)setState(report?{status:"ready",report}:{status:"error"});
      }catch{if(current)setState({status:"error"});}
    })();
    return ()=>{current=false;};
  },[businessId,day,month]);
  return <article lang={locale} className="max-w-xl space-y-2 text-sm" aria-label={t.title}>
    <h3 className="font-medium">{t.title} · <time dateTime={month}>{month}</time></h3>
    {state.status==="loading"&&<p role="status">{t.busy}</p>}
    {state.status==="error"&&<p role="alert">{t.failure}</p>}
    {state.report&&<PayrollRows report={state.report} locale={locale}/>}
  </article>;
}
