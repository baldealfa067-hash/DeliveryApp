import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

export type MenuProposal={itemName:string;change:"price";price:number}|{itemName:string;change:"name";name:string};
type MenuItem={id:string;name:string;price:number;promotion_enabled:boolean;promotion_percent:number};
const copy={
 pt:["Menu público · Por confirmar","Atual","Novo","Confirmar alteração","Descartar","Alteração gravada no menu público.","O item mudou ou já não está disponível. Pede uma nova prévia.","Não encontrei um item único com esse nome no menu público.","A consultar o menu…","Sem alteração.","Se houver uma promoção ativa, o preço final segue as regras dessa promoção.","Não consegui consultar o menu público."],
 fr:["Menu public · À confirmer","Actuel","Nouveau","Confirmer la modification","Annuler","Modification enregistrée dans le menu public.","L’article a changé ou n’est plus disponible. Demandez un nouvel aperçu.","Aucun article unique de ce nom dans le menu public.","Consultation du menu…","Aucune modification.","Si une promotion est active, ses règles déterminent le prix final.","Impossible de consulter le menu public."],
 en:["Public menu · Awaiting confirmation","Current","New","Confirm change","Discard","Change saved to the public menu.","The item changed or is unavailable. Request a new preview.","I couldn’t match one public menu item by that name.","Checking the menu…","No change.","If a promotion is active, its rules determine the final price.","I couldn’t look up the public menu."],
} as const;
export function RestaurantAiMenuReview({businessId,proposal,locale,onDismiss,requestId}:{requestId:string;businessId:string;proposal:MenuProposal;locale:AiLanguage;onDismiss:()=>void}) {
 const qc=useQueryClient(), t=copy[locale], inFlight=useRef(false);
 const [row,setRow]=useState<MenuItem|null>(null);
 const [status,setStatus]=useState<"loading"|"ready"|"unmatched"|"unavailable"|"saving"|"saved"|"stale">("loading");
 useEffect(()=>{
  let current=true;
  void (async()=>{
   try{
    // Escape ILIKE wildcard characters before matching; a name never selects other businesses.
    const exact=proposal.itemName.replace(/[\\%_]/g,"\\$&");
    const r=await supabase.from("menu_items").select("id,name,price,promotion_enabled,promotion_percent")
      .eq("business_id",businessId).ilike("name",exact).limit(2);
    if(!current)return;
    if(r.error)setStatus("unavailable");
    else if(r.data?.length!==1)setStatus("unmatched");
    else {setRow(r.data[0]);setStatus("ready");}
   }catch{if(current)setStatus("unavailable");}
  })();
  return ()=>{current=false};
 },[businessId,proposal]);
 const price=(n:number)=>new Intl.NumberFormat(locale).format(n)+" CFA";
 const isPrice=proposal.change==="price";
 const unchanged=row&&(isPrice?row.price===proposal.price:row.name===proposal.name);
 const confirm=async ()=>{
  if(!row||unchanged||status!=="ready"||inFlight.current)return;
  inFlight.current=true;setStatus("saving");
  try{
   const update=isPrice?{price:proposal.price}:{name:proposal.name};
   const r=await supabase.from("menu_items").update(update).eq("business_id",businessId).eq("id",row.id)
    .eq("name",row.name).eq("price",row.price).eq("promotion_enabled",row.promotion_enabled)
    .eq("promotion_percent",row.promotion_percent).select("id").setHeader("X-Client-Info","itudoo-menu/"+requestId).maybeSingle();
   if(r.error||!r.data)setStatus("stale");
   else{setStatus("saved");void qc.invalidateQueries();}
  }catch{setStatus("stale");}finally{inFlight.current=false;}
 };
 return <section aria-label={t[0]} className="max-w-xl space-y-3 rounded-2xl border border-orange-200 bg-white p-4 text-sm" lang={locale}>
  <h3 className="font-semibold">{status==="saved"?t[5]:t[0]}</h3>
  {row&&status!=="saved"&&<><p className="break-words font-medium">{row.name}</p>
   <dl className="grid grid-cols-2 gap-2"><div><dt>{t[1]}</dt><dd className="break-words">{isPrice?price(row.price):row.name}</dd></div>
    <div><dt>{t[2]}</dt><dd className="break-words font-medium">{isPrice?price(proposal.price):proposal.name}</dd></div></dl>
    {isPrice&&row.promotion_enabled&&<p>{t[10]}</p>}</>}
  {status==="unmatched"||status==="unavailable"||status==="stale"||status==="loading"||unchanged?
    <p role="status">{status==="unmatched"?t[7]:status==="unavailable"?t[11]:status==="stale"?t[6]:status==="loading"?t[8]:t[9]}</p>:null}
  {status!=="saved"&&<div className="flex flex-wrap gap-2">
   {status==="ready"&&!unchanged&&<Button type="button" onClick={()=>void confirm()}>{t[3]}</Button>}
   <Button type="button" variant="ghost" onClick={onDismiss} disabled={status==="saving"}>{t[4]}</Button>
  </div>}
 </section>;
}
