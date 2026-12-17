import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {supabase} from "@/integrations/supabase/client";
import type {AiLanguage} from "@/lib/itudoo-ai-pilot-locale";

const words={
 pt:{download:"Descarregar foto do comprovativo",unavailable:"A fotografia não está disponível",failed:"Não foi possível descarregar a fotografia"},
 fr:{download:"Télécharger la photo du justificatif",unavailable:"La photo n’est pas disponible",failed:"Impossible de télécharger la photo"},
 en:{download:"Download receipt photo",unavailable:"Receipt photo unavailable",failed:"Could not download the receipt photo"},
} as const;
const extensions:Record<string,string>={"image/png":"png","image/jpeg":"jpg","image/webp":"webp"};

// Match the Ak House pilot's stable business ID. Keep saved attachments
// accessible when the AI is paused, without querying the RPC for other shops.
const RECEIPT_PHOTO_PILOT_BUSINESS_ID = "68acd885-2cde-44c9-b174-2525a9091b7d";
export function useRecordedReceiptPhotos(businessId:string,kind:"purchase"|"expense",ids:string[]){
 return useQuery({
  queryKey:["restaurant-ai-receipt-photos",businessId,kind,ids],enabled:businessId===RECEIPT_PHOTO_PILOT_BUSINESS_ID&&!!ids.length, retry:false,
  queryFn:async()=>{
   const found=new Set<string>();
   for(let i=0;i<ids.length;i+=200){
    const result=await supabase.rpc("itudoo_ai_list_receipt_photos",{p_business_id:businessId,p_kind:kind,p_ids:ids.slice(i,i+200)});
    if(result.error)throw result.error;
    for(const id of result.data??[])found.add(id);
   }
   return found;
  },
 });
}
export function RecordedReceiptPhoto({businessId,id,language}:{businessId:string;id:string;language:AiLanguage}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const t=words[language];
 const download=async()=>{
  if(busy)return;
  setBusy(true);setMessage("");
  try{
   const {data,error}=await supabase.rpc("itudoo_ai_read_receipt_photo",{p_business_id:businessId,p_request_id:id});
   if(error)throw error;
   const extension=data&&Object.prototype.hasOwnProperty.call(extensions,data.mime)?extensions[data.mime]:null;
   if(!data||!extension){setMessage(t.unavailable);return;}
   const bytes=Uint8Array.from(atob(data.data),x=>x.charCodeAt(0));
   const url=URL.createObjectURL(new Blob([bytes],{type:data.mime}));
   try{const anchor=document.createElement("a");anchor.href=url;anchor.download="comprovativo."+extension;anchor.click();}
   finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }catch{setMessage(t.failed);}finally{setBusy(false);}
 };
 return <div>
  <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>void download()}>{t.download}</Button>
  {message&&<p role="alert">{message}</p>}
 </div>;
}
