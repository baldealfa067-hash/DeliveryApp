import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { todayInBissau } from "@/hooks/useRestaurantBusinessDay";
import { formatCFA } from "@/lib/format";
import { aiText, type AiLanguage } from "@/lib/itudoo-ai-pilot-locale";
import { fileData } from "@/components/RestaurantAiLedger";
import { RecordedReceiptPhoto } from "@/components/RestaurantAiReceiptPhoto";
import type { Draft } from "../../supabase/functions/_shared/itudoo-ai-ledger-draft";

const words={
 pt:{title:"Rever despesa",kind:"Tipo de despesa",operational:"Despesa operacional",personal:"Despesa pessoal",help:"Confirma uma despesa já paga. Não entra no stock nem cria dívida ao fornecedor.",description:"Descrição da despesa",select:"Selecionar",confirm:"Confirmar despesa",discard:"Descartar prévia",processing:"A confirmar…",saved:"Despesa registada",retry:"Não confirmei o resultado. Tenta novamente com a mesma referência; não será criada outra despesa."},
 fr:{title:"Vérifier la dépense",kind:"Type de dépense",operational:"Dépense de fonctionnement",personal:"Dépense personnelle",help:"Confirme une dépense déjà payée. Aucun mouvement de stock ni dette fournisseur.",description:"Description de la dépense",select:"Sélectionner",confirm:"Confirmer la dépense",discard:"Écarter l’aperçu",processing:"Confirmation…",saved:"Dépense enregistrée",retry:"Résultat non confirmé. Réessaie avec la même référence, sans créer une autre dépense."},
 en:{title:"Review expense",kind:"Expense type",operational:"Operating expense",personal:"Personal expense",help:"Confirm an already-paid expense. This will not change inventory or create a supplier debt.",description:"Expense description",select:"Select",confirm:"Confirm expense",discard:"Discard preview",processing:"Confirming…",saved:"Expense recorded",retry:"Could not confirm the result. Retry using the same reference; a second expense will not be created."},
} as const;

export function RestaurantAiExpenseReview({businessId,draft,language,photo,initialKind,onDiscard}:{onDiscard?:()=>void;businessId:string;draft:Draft;language:AiLanguage;photo?:File|null;initialKind?:"operational"|"personal"|null}){
 const qc=useQueryClient(),t=words[language],l=(x:Parameters<typeof aiText>[1])=>aiText(language,x);
 const [date,setDate]=useState(draft.date??""),[description,setDescription]=useState(draft.description??"");
 const [kind,setKind]=useState<"operational"|"personal"|"">(initialKind??"");
 const [method,setMethod]=useState(draft.payment==="cash"||draft.payment==="orange_money"?draft.payment:"");
 const [amount,setAmount]=useState(draft.amount?.toString()??"");
 const [status,setStatus]=useState<"review"|"working"|"uncertain"|"saved"|"discarded">("review");
 const running=useRef(false),command=useRef<Database["public"]["Functions"]["itudoo_ai_record_receipt"]["Args"]>();
 const valid=/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&date<=todayInBissau()
   &&(kind==="operational"||kind==="personal")&&description.trim().length>0&&description.trim().length<=300&&(method==="cash"||method==="orange_money")&&/^\d{1,9}$/.test(amount)&&Number(amount)>0;
 const apply=async()=>{
  if(running.current||(!command.current&&!valid)||(status!=="review"&&status!=="uncertain"))return;
  running.current=true;setStatus("working");
  try{
   if(!command.current)command.current={p_business_id:businessId,p_request_id:crypto.randomUUID(),p_kind:"expense",p_date:date,p_method:method,p_amount:Number(amount),
      p_expense_kind:kind||undefined,p_description:description.trim(),...(photo?{p_photo:await fileData(photo)}:{})};
   const result=await supabase.rpc("itudoo_ai_record_receipt",command.current);
   if(result.error||result.data?.status!=="saved"||result.data.id!==command.current.p_request_id)throw new Error("expense_unconfirmed");
   setStatus("saved");
   for(const key of ["restaurant-expenses","restaurant-ai-receipt-photos","restaurant-monthly-spending","restaurant-operations-finance","restaurant-station-finance"])void qc.invalidateQueries({queryKey:[key,businessId]});
  }catch{setStatus("uncertain");}finally{running.current=false;}
 };
 if(status==="saved"&&command.current)return <div role="status">
  {t.saved} · {kind&&t[kind]} · {formatCFA(command.current.p_amount)}
  {photo&&<RecordedReceiptPhoto businessId={businessId} id={command.current.p_request_id} language={language}/>}
 </div>;
 if(status==="discarded")return null;
 return <form aria-label={t.title} className="grid gap-3 rounded-xl border border-orange-200 p-3" onSubmit={e=>{e.preventDefault();void apply();}}>
  <h3 className="font-semibold">{t.title}</h3><p>{t.help}</p>
  {photo&&<p>{l("photo")}: {photo.name}</p>}
  <fieldset disabled={status!=="review"} className="grid gap-2">
   <label>{t.kind} <select required value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>
    <option value="">{t.select}</option><option value="operational">{t.operational}</option><option value="personal">{t.personal}</option>
   </select></label>
   <label>{t.description}<Input required maxLength={300} value={description} onChange={e=>setDescription(e.target.value)}/></label>
   <label>{l("date")}<Input required type="date" max={todayInBissau()} value={date} onChange={e=>setDate(e.target.value)}/></label>
   <label>{l("total")} (FCFA)<Input required type="number" min="1" max="999999999" step="1" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   <label>{l("payment")} <select required value={method} onChange={e=>setMethod(e.target.value as typeof method)}>
    <option value="">{t.select}</option><option value="cash">{l("cash")}</option><option value="orange_money">{l("orange_money")}</option>
   </select></label>
  </fieldset>
  {status==="uncertain"&&<p role="alert">{t.retry}</p>}
  <Button type="submit" disabled={status==="working"||(!command.current&&!valid)}>{status==="working"?t.processing:t.confirm}</Button>
  {status==="review"&&<Button type="button" variant="ghost" onClick={()=>{onDiscard?.();setStatus("discarded")}}>{t.discard}</Button>}
 </form>;
}
