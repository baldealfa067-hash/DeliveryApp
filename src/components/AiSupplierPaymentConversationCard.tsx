import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { AiLanguage } from "@/lib/itudoo-ai-pilot-locale";
import type { SupplierPaymentProposal } from "../../supabase/functions/_shared/itudoo-ai-supplier-payment-plan";
import { RestaurantAiSupplierPaymentReview, type AiSupplierPaymentCommand } from "./RestaurantAiSupplierPaymentReview";

const words={
  pt:{loading:"A consultar as compras em dívida…",error:"Não consegui consultar as compras em dívida.",none:"Não encontrei compras em dívida com esse nome exato. Confirma o nome em Fornecedores.",retry:"Tentar novamente"},
  fr:{loading:"Recherche des achats impayés…",error:"Impossible de consulter les achats impayés.",none:"Aucun achat impayé trouvé avec ce nom exact. Vérifie le nom dans Fournisseurs.",retry:"Réessayer"},
  en:{loading:"Checking unpaid purchases…",error:"Could not check unpaid purchases.",none:"No unpaid purchases matched that exact name. Check the supplier name in Suppliers.",retry:"Retry"},
} as const;

export function AiSupplierPaymentConversationCard({businessId,ownerScope,proposal,language}:{
  businessId:string; ownerScope:string; proposal:SupplierPaymentProposal; language:AiLanguage;
}) {
 const qc=useQueryClient();
 const [version,setVersion]=useState(0);
 const t=words[language];
 const options=useQuery({
   queryKey:["restaurant-ai-supplier-payment-choices",businessId,ownerScope,proposal.supplier,version],
   queryFn:async()=>{
    const r=await supabase.rpc("itudoo_ai_supplier_payment_choices",{p_business_id:businessId,p_supplier_name:proposal.supplier});
    if(r.error||!Array.isArray(r.data))throw new Error("supplier_payment_choices");
    return r.data;
   },
   staleTime:0,gcTime:0,retry:false,
 });
 if(options.isPending)return <p role="status">{t.loading}</p>;
 if(options.isError)return <div><p role="alert">{t.error}</p><Button type="button" onClick={()=>void options.refetch()}>{t.retry}</Button></div>;
 if(!options.data.length)return <p role="status">{t.none}</p>;
 return <RestaurantAiSupplierPaymentReview key={version} businessId={businessId} invoices={options.data} language={language}
  initialAmount={proposal.amount} initialMethod={proposal.method} onRequestRefresh={()=>setVersion(x=>x+1)}
  record={async (request:AiSupplierPaymentCommand)=>{
    const r=await supabase.rpc("itudoo_ai_record_supplier_payment",request);
    if(r.error?.code==="PT409"&&r.error.message==="O saldo da compra mudou; volta a rever o pagamento")return {status:"stale"};
    if(r.error||!r.data)throw new Error("supplier_payment_unconfirmed");
    for(const prefix of ["restaurant-purchases","restaurant-supplier-payments","restaurant-operations-finance","restaurant-monthly-spending"])
      void qc.invalidateQueries({queryKey:[prefix,businessId]});
    return r.data;
  }}/>;
}
