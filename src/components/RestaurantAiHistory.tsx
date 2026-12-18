import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

type Row={seq:number;at:string;thread_id?:string;role?:string;content?:string;tool?:string;outcome?:string;record_id?:string;owner_id?:string};
type Page={enabled:boolean;items?:Row[];status?:string};
type View="threads"|"messages"|"activity";
type Event="requested"|"cancelled"|"failed";
const rpc=supabase.rpc.bind(supabase) as unknown as (name:string,args:Record<string,unknown>)=>Promise<{data:Page|null;error:unknown}>;
async function history(business:string,op:string,args:Record<string,unknown>={}){
 const {data,error}=await rpc("itudoo_ai_history",{p_business_id:business,p_operation:op,...args});
 if(error||!data||data.status==="stale")throw new Error("history");
 return data;
}
const labels:Record<string,string[]>={
 history:["Histórico","Historique","History"],threads:["Conversas","Conversations","Chats"],activity:["Atividade","Activité","Activity"],
 back:["Voltar","Retour","Back"],close:["Fechar histórico","Fermer l’historique","Close history"],
 enable:["Ativar histórico","Activer l’historique","Enable history"],disable:["Pausar histórico","Suspendre l’historique","Pause history"],
 info:["Guarda novas conversas filtradas por 30 dias. A atividade mantém as referências dos registos. Pausar interrompe o arquivo, sem apagar o que já foi guardado.",
 "Les conversations filtrées sont conservées 30 jours. Les références des actions restent disponibles. La pause suspend l’archivage sans effacer les données.",
 "Filtered chats are kept for 30 days. Activity keeps record references. Pausing stops archiving without erasing saved data."],
 empty:["Sem registos neste período.","Aucun enregistrement pour cette période.","No records in this period."],
 loading:["A consultar…","Chargement…","Loading…"],retry:["Tentar novamente","Réessayer","Retry"],
 error:["Não foi possível sincronizar o histórico.","Impossible de synchroniser l’historique.","Could not sync history."],
 older:["Mais antigos","Plus anciens","Older"],recent:["Mais recentes","Plus récents","Latest"],
 you:["Tu","Vous","You"],stock:["Stock","Stock","Stock"],market:["Lista de Feira","Liste de courses","Shopping list"],
 market_edit:["Edição da lista","Modification de liste","List edit"],purchase:["Compra","Achat","Purchase"],
 expense:["Despesa","Dépense","Expense"],staff_profile_review:["Ficha salarial","Fiche de paie","Employee record"],
 payroll_payment_review:["Registo salarial","Salaire enregistré","Payroll record"],supplier_payment_review:["Pagamento registado ao fornecedor","Règlement fournisseur","Supplier payment record"],
 menu_change:["Alteração do menu","Modification du menu","Menu change"],price_advice:["Sugestão de preço","Conseil de prix","Price advice"],
 payroll_pending_month:["Consulta salarial","Consultation des salaires","Payroll query"],report:["Relatório","Rapport","Report"],
 voice_report:["Consulta por voz","Rapport vocal","Voice report"],pdf:["PDF de vendas","PDF des ventes","Sales PDF"],
 requested:["Pedido","Demande","Requested"],prepared:["Proposta","Proposition","Proposed"],confirmed:["Confirmado","Confirmé","Confirmed"],
 cancelled:["Cancelado","Annulé","Cancelled"],expired:["Expirou","Expiré","Expired"],failed:["Falhou","Échec","Failed"],
 undone:["Desfeito","Annulé après confirmation","Undone"],undo_failed:["Falha ao desfazer","Échec de l’annulation","Undo failed"],
};
const word=(locale:AiLanguage,key:string)=>labels[key]?.[locale==="fr"?1:locale==="en"?2:0]??key;
export function useAiActivity(business:string,ownerKey:string|null,generation:()=>string|null|undefined){
 const [failed,setFailed]=useState(false);
 const client=useQueryClient();
 const log=(tool:string,id:string,outcome:Event="requested")=>{
  if(!ownerKey)return;
  const thread=generation?.();
  if(!thread)return;
  void history(business,outcome,{p_thread:thread,p_request_id:id,p_tool:tool})
   .then(()=>{setFailed(false);void client.invalidateQueries({queryKey:["ai-archive",ownerKey]})})
   .catch(()=>setFailed(true));
 };
 return {log,failed};
}

export function RestaurantAiHistory({businessId,ownerKey,language,failed,sidebar=false}:{businessId:string;ownerKey:string;language:AiLanguage;failed:boolean;sidebar?:boolean}){
 const [open,setOpen]=useState(false), [view,setView]=useState<View>("threads");
 const [thread,setThread]=useState<string|null>(null),[before,setBefore]=useState<number|null>(null);
 const [saving,setSaving]=useState(false),[error,setError]=useState(false);
 const t=(key:string)=>word(language,key);
 const select=(tab:View,id:string|null=null)=>{setView(tab);setThread(id);setBefore(null);setError(false)};
 const page=useQuery({queryKey:["ai-archive",ownerKey,view,thread,before],enabled:open,retry:false,gcTime:0,
  queryFn:()=>history(businessId,view,{p_thread:thread,p_before:before})});
 const toggle=async()=>{
  if(saving)return;
  setSaving(true);setError(false);
  try{await history(businessId,page.data?.enabled?"disable":"enable");select("threads");await page.refetch()}
  catch{setError(true)}finally{setSaving(false)}
 };
 const rows=page.data?.items??[], canPage=rows.length===(view==="messages"?60:30);
 const date=(s:string)=>new Date(s).toLocaleString(language,{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Bissau"});
 return <div className={sidebar?(open?"min-w-0 lg:w-64":"min-w-0"):"contents"}>
  <Button type="button" variant="outline" size="sm" aria-expanded={open} className={sidebar?"justify-start border-0 bg-transparent shadow-none":undefined} onClick={()=>{select("threads");setOpen(!open)}}>
   <History aria-hidden className="mr-2 size-4"/>{t("history")}
  </Button>
  {failed&&<small role="status">{t("error")}</small>}
  {open&&<section aria-label={t("history")} className={sidebar?"max-h-[34dvh] w-full min-w-0 space-y-3 overflow-y-auto overscroll-contain py-3 text-sm lg:max-h-none lg:pr-2":"w-full min-w-0 space-y-3 rounded-2xl border bg-white p-3 text-sm"}>
   <div className="flex flex-wrap items-center gap-2">
    {(["threads","activity"] as const).map(tab=><Button type="button" size="sm" key={tab}
     className={sidebar?"px-2":undefined} variant={view===tab?"default":"outline"} onClick={()=>select(tab)}>{t(tab)}</Button>)}
    <Button type="button" variant="ghost" size="icon" className={sidebar?"ml-auto size-8 shrink-0":"ml-auto"} aria-label={t("close")} onClick={()=>setOpen(false)}><X className="size-4"/></Button>
   </div>
   {page.isLoading&&<p role="status">{t("loading")}</p>}
   {(error||page.isError)&&<p role="alert">{t("error")} <button type="button" className="underline" onClick={()=>{setError(false);void page.refetch()}}>{t("retry")}</button></p>}
   {page.data&&!page.isError&&<>
    <p className="text-xs leading-relaxed text-stone-600">{t("info")}</p>
    <Button type="button" size="sm" variant={page.data.enabled?"outline":"default"} disabled={saving} onClick={toggle}>{t(page.data.enabled?"disable":"enable")}</Button>
    {page.data.enabled&&<>
     {view==="messages"&&<Button type="button" variant="ghost" size="sm" onClick={()=>select("threads")}>{t("back")}</Button>}
     {before!==null&&<Button type="button" variant="ghost" size="sm" onClick={()=>setBefore(null)}>{t("recent")}</Button>}
     <ol className="max-h-[46dvh] space-y-2 overflow-y-auto">
      {!rows.length&&<li>{t("empty")}</li>}
      {rows.map(r=><li key={r.seq} className="break-words rounded-xl bg-stone-50 px-3 py-2">
       <time dateTime={r.at} className="block text-xs text-stone-600">{date(r.at)}</time>
       {view==="threads"?<button type="button" className="block w-full py-2 text-left font-medium underline" onClick={()=>select("messages",r.thread_id)}>{r.role==="tool"?t(r.content??""):r.content}</button>:
        view==="messages"&&r.role==="tool"?<p>{t("requested")} · {t(r.content??"")}</p>:
        view==="messages"?<p><strong>{r.role==="user"?t("you"):"iTudoo AI"}</strong> · {r.content}</p>:
        <><strong>{t(r.tool??"")}</strong> · {t(r.outcome??"")} · {t("you")}
         {r.record_id&&<code className="block break-all text-xs">{r.record_id}</code>}</>}
      </li>)}
     </ol>
     {canPage&&<Button type="button" size="sm" variant="outline" onClick={()=>setBefore(Math.min(...rows.map(r=>r.seq)))}>{t("older")}</Button>}
    </>}
   </>}
  </section>}
 </div>;
}
