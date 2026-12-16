import { ArrowUp, FileDown, Mic, Square, Paperclip, PhoneCall, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
import { RestaurantAiLedger, fileData, useRestaurantAiPilotStatus, type ReceiptRequest } from "@/components/RestaurantAiLedger";
import { RestaurantAiPhase1, voiceStockPlan, type Phase1Command, type Phase1Route } from "@/components/RestaurantAiPhase1";
import { phase1Clarification, phase1Text } from "@/lib/itudoo-ai-phase1-copy";
import { RestaurantAiWhatsApp } from "@/components/RestaurantAiWhatsApp";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { formatCFA } from "@/lib/format";
import { useAssistantLiveVoice } from "@/hooks/useAssistantLiveVoice";
import { useAssistantVoice } from "@/hooks/useAssistantVoice";
import { aiText, toAiLanguage, type AiLanguage, type aiCopy } from "@/lib/itudoo-ai-pilot-locale";
import { useRestaurantBusinessDay } from "@/hooks/useRestaurantBusinessDay";

import { namedSupplier, soldProductQuestion, receiptMessage, resolveQuestion, type QuestionIntent, type Topic } from "../../supabase/functions/_shared/itudoo-ai-conversation";

import { inferAiLanguage, pdfTerms, salesPdf, salesPdfWindow, type PdfWindow, type SalesExport } from "@/lib/itudoo-ai-sales-pdf";

const modules = {
  sales: { recorded_sales: "money", order_count: "count" },
  expenses: { operational_expenses: "money", personal_expenses: "money" },
  stock: { tracked_products: "count", out_of_stock_products: "count", known_inventory_value: "money" },
  suppliers: { purchases_total: "money", payments_in_period: "money", current_outstanding: "money" },
  customer_debt: { payments_in_period: "money", current_outstanding: "money", current_overdue: "money" },
  employees: { employee_count: "count", paid_in_period: "money", pending_registered_payroll: "money" },
  cash: { cash_receipts: "money", orange_money_receipts: "money", closed_days: "count", cash_difference: "money" },
  profit: { gross_profit: "money", estimated_operating_result: "money", sales_without_cost: "count" },
} as const;
type Answer = { id: string; from: string; to: string; topic: Topic; data: Json; question?: string; explanation?: string; supplierName?: string; productName?: string; replyLanguage?: AiLanguage };
function record(value: Json | undefined) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
type StockChange={id:string;action:"add_stock"|"rename_stock";name:string;newName?:string;unit?:string;amount?:number;before?:number;after?:number;linkedMenuStock?:boolean;question:string;locale:AiLanguage;state?:"applied"|"discarded"|"stale"};
type StockAttempt={name:string;action:string;amount?:number;unit?:string;new_name?:string};
function explicitStockRequest(message:string):StockAttempt|undefined {
 const add=message.match(/^adiciona\s+(\d{1,6}(?:[,.]\d{1,3})?)\s+ao\s+stock\s+de\s+[«"“]([^»"”]{1,120})[»"”][.!]?$/iu);
 if(add)return {action:"add_stock",amount:Number(add[1].replace(",",".")),name:add[2]};
 const rename=message.match(/^muda\s+o\s+nome\s+de\s+[«"“]([^»"”]{1,120})[»"”]\s+para\s+[«"“]([^»"”]{1,120})[»"”][.!]?$/iu);
 return rename ? {action:"rename_stock",name:rename[1],new_name:rename[2]}:undefined;
}
const dayMs = 86_400_000;

export function RestaurantAiReport({ businessId, businessName, embedded = false, language: controlled, onLanguageChange }: { businessId: string; businessName?: string; embedded?: boolean; language?: AiLanguage; onLanguageChange?: (language: AiLanguage) => void }) {
  const { t: baseT, i18n } = useTranslation();
  const queryClient=useQueryClient();
  const { data: pilotStatus } = useRestaurantAiPilotStatus(businessId);
  const pilot=pilotStatus?.enabled;
  const [phase1Command,setPhase1Command]=useState<Phase1Command|null>(null);
  const [phase1Busy,setPhase1Busy]=useState(false);
  const [phase1Pending,setPhase1Pending]=useState(false);
  const [pauseBusy,setPauseBusy]=useState(false);
  const [pauseError,setPauseError]=useState(false);
  const phase1=pilotStatus?.phase1&&!pilotStatus.demo;
  type AgentTurn={question:string;answer:string;locale:AiLanguage};
  const [agentTurns,setAgentTurns]=useState<AgentTurn[]>([]);
  const [agentBusy,setAgentBusy]=useState(false);
  const [stockChanges,setStockChanges]=useState<StockChange[]>([]);
  const [stockApplying,setStockApplying]=useState<string|null>(null);
  const applying=useRef(false);
  const promptedStatus=(status:string):keyof typeof aiCopy=>({
    product_match:"stockMatch",untracked:"stockUntracked",quantity_unit:"stockUnit",duplicate_name:"stockDuplicate",changed:"stockFresh",expired:"stockFresh",
  } as Record<string,keyof typeof aiCopy>)[status]??"stockFail";
  const presentStock=(v:Record<string,unknown>,question:string,locale:AiLanguage)=>{
    if(v.status==="ready"&&typeof v.id==="string"&&(v.action==="add_stock"||v.action==="rename_stock")&&typeof v.name==="string"){
      setStockChanges(p=>[...p,{...v,question,locale} as StockChange].slice(-8));
    }else{
      setAgentTurns(p=>[...p,{question,answer:aiText(locale,promptedStatus(String(v.status)))+(typeof v.unit==="string"?" ("+v.unit+")":""),locale}].slice(-12));
    }
  };
  const applyStock=async(p:StockChange)=>{
    if(applying.current||p.state)return;
    applying.current=true;setStockApplying(p.id);
    try{
      const r=await supabase.functions.invoke("itudoo-ai-ledger",{body:{action:"stock_apply",businessId,id:p.id}});
      if(r.error||!r.data)throw new Error("stock");
      if(r.data.status==="applied"){
        setStockChanges(rows=>rows.map(row=>row.id===p.id?{...row,state:"applied"}:row));
        ["restaurant-products","restaurant-inventory","restaurant-stock","restaurant-movements","menu-items","restaurant-product-menu","restaurant-recipe","menu-para-manual","business"].forEach(key=>{void queryClient.invalidateQueries({queryKey:[key]});});
      }else{
        setStockChanges(rows=>rows.map(row=>row.id===p.id?{...row,state:"stale"}:row));
        setAgentTurns(rows=>[...rows,{question:p.question,answer:aiText(p.locale,promptedStatus(r.data.status)),locale:p.locale}].slice(-12));
      }
    }catch{setAgentTurns(rows=>[...rows,{question:p.question,answer:aiText(p.locale,"stockFail"),locale:p.locale}].slice(-12));}
    finally{applying.current=false;setStockApplying(null);}
  };
  const agentHistory=useRef<{role:"user"|"assistant";content:string}[]>([]);
  const [selectedLanguage,setSelectedLanguage]=useState<AiLanguage|null>(null);
  const [pdfNotice,setPdfNotice]=useState<{text:string;locale:AiLanguage}|null>(null);
  const [documents,setDocuments]=useState<{id:string;question:string;locale:AiLanguage;file:Blob;fictitious:boolean}[]>([]);
  const documentGeneration=useRef(0);
  const applyLanguage=(value:AiLanguage)=>{setSelectedLanguage(value);onLanguageChange?.(value);};
  const language=controlled??selectedLanguage??toAiLanguage(i18n.resolvedLanguage??i18n.language);
  const t=pilot?i18n.getFixedT(language):baseT;
  const l=(k:keyof typeof aiCopy)=>aiText(language,k);
  const voice=useAssistantVoice();
  const live=useAssistantLiveVoice(businessId,language,async ({from,to,language:locale})=>{
    try{
      await documentRequest.mutateAsync({window:{from,to},locale,question:pdfTerms(locale).example,id:crypto.randomUUID(),epoch:documentGeneration.current});
      return true;
    }catch{return false}
  },phase1?(lines)=>{
    if(phase1Busy||phase1Pending)return false;
    const plan=voiceStockPlan(lines,day);if(!plan)return false;
    setPhase1Command({id:crypto.randomUUID(),message:phase1Text("voiceSource",language),locale:language,plan});return true;
  }:undefined);
  const liveWords={
    pt:["Voz ao vivo","Terminar chamada","A ligar…","Chamada ativa · consulta de vendas e caixa","Não foi possível ligar. Verifica o microfone e tenta novamente.","Disponível depois de ligar a API."],
    fr:["Voix en direct","Terminer l’appel","Connexion…","Appel en cours · ventes et caisse","Connexion impossible. Vérifiez le microphone et réessayez.","Disponible après connexion de l’API."],
    en:["Live voice","End call","Connecting…","Call in progress · sales and cash","Couldn’t connect. Check your microphone and try again.","Available after the API is connected."],
  }[language];
  const [voiceUrl,setVoiceUrl]=useState<string|null>(null);
  const [voiceError,setVoiceError]=useState(false);
  const [transcriptReady,setTranscriptReady]=useState(false);
  const [voiceText,setVoiceText]=useState("");
  const [voiceSubmitted,setVoiceSubmitted]=useState(false);
  const questionField=useRef<HTMLInputElement>(null);
  const voiceEpoch=useRef(0);
  useEffect(()=>{
    if (!voice.clip) {setVoiceUrl(null);return}
    const url=URL.createObjectURL(voice.clip);setVoiceUrl(url);
    return ()=>URL.revokeObjectURL?.(url);
  },[voice.clip]);
  const transcription=useMutation({
    mutationFn:async ({clip,epoch,send}:{clip:Blob;epoch:number;send?:boolean})=>{
      const audio=await fileData(clip);
      const {data,error}=await supabase.functions.invoke<{text:string}>("itudoo-ai-ledger",{body:{action:"transcribe",businessId,audio,locale:"auto"}});
      if(error||!data?.text)throw new Error("transcription");
      return {text:data.text,epoch,send};
    },
    onSuccess:({text,epoch,send})=>{
      if(epoch!==voiceEpoch.current)return;
      const message=[question.trim(),text].filter(Boolean).join(" ").slice(0,2500);
      setVoiceText(text);setTranscriptReady(true);
      if(send){setVoiceSubmitted(true); routeQuestion(message);}else{setQuestion(message);applyLanguage(inferAiLanguage(text,language));}
      questionField.current?.focus();
    },
    onError:()=>setVoiceError(true),
  });
  const day = useRestaurantBusinessDay();
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [question, setQuestion] = useState("");
  const [photo, setPhoto] = useState<File|null>(null);
  const [receipt, setReceipt] = useState<ReceiptRequest|null>(null);
  const [awaitingPhoto, setAwaitingPhoto] = useState("");
  const [followup, setFollowup] = useState(false);
  const attachment = useRef<HTMLInputElement>(null);
  const receiptId = useRef(0);
  const [clarify, setClarify] = useState(false);
  const [reportTopic, setReportTopic] = useState<Topic>("all");
  const conversation = useRef<HTMLDivElement>(null);
  const formatCount = new Intl.NumberFormat(pilot ? language : i18n.language === "kri" ? "pt" : i18n.language);
  const cfaOrUnavailable = (value: Json | undefined) => typeof value === "number" ? formatCFA(value) : t("itudooAi.unavailable");
  const valid = !!from && !!to && from <= to && to <= day && Date.parse(to) - Date.parse(from) <= 30 * dayMs;
  const documentRequest=useMutation({
    mutationFn:async ({window,locale,question,id,epoch}:{window:PdfWindow;locale:AiLanguage;question:string;id:string;epoch:number})=>{
      const {data,error}=await supabase.functions.invoke<SalesExport>("itudoo-ai-ledger",{
        body:{action:"sales_export",businessId,from:window.from,to:window.to}
      });
      if(error||!data)throw new Error("export");
      return {file:await salesPdf(data,locale,!!pilotStatus?.demo),locale,question,id,epoch,fictitious:!!pilotStatus?.demo};
    },
    onSuccess:({epoch,...doc})=>{if(epoch===documentGeneration.current)setDocuments(old=>[...old,doc].slice(-8));},
    onError:(_,args)=>{if(args.epoch===documentGeneration.current)setPdfNotice({text:pdfTerms(args.locale).failure,locale:args.locale});}
  });
  const lookup = useMutation({
    mutationFn: async ({ topic, from, to, question, supplierName, productName, replyLanguage }: QuestionIntent & { question?: string; supplierName?: string; productName?: string; replyLanguage?: AiLanguage }) => {
      if (productName && pilot) {
        const response = await supabase.functions.invoke<Json>("itudoo-ai-ledger",{
          body:{action:"product_sales",businessId,name:productName,from,to},
        });
        if (response.error) throw response.error;
        return {id:crypto.randomUUID(),topic,from,to,question,data:response.data,productName,replyLanguage};
      }
      if (supplierName && pilot) {
        const response = await supabase.functions.invoke<Json>("itudoo-ai-ledger", {
          body: { action:"supplier", businessId,name:supplierName,from,to },
        });
        if (response.error) throw response.error;
        return {id:crypto.randomUUID(),topic,from,to,question,data:response.data,supplierName,replyLanguage};
      }
      const args = { p_business_id: businessId, p_from: from, p_to: to };
      let result;
      switch (topic) {
        case "sales": result = await supabase.rpc("itudoo_ai_sales_summary", {
          p_business_id: businessId, p_start_at: `${from}T08:00:00Z`,
          p_end_at: new Date(Date.parse(`${to}T08:00:00Z`) + dayMs).toISOString(),
        }); break;
        case "expenses": result = await supabase.rpc("itudoo_ai_expenses_summary", {
          p_business_id: businessId, p_start_date: from, p_end_date: to,
        }); break;
        case "stock": result = await supabase.rpc("itudoo_ai_stock_summary", { p_business_id: businessId }); break;
        case "suppliers": result = await supabase.rpc("itudoo_ai_supplier_summary", args); break;
        case "customer_debt": result = await supabase.rpc("itudoo_ai_customer_debt_summary", args); break;
        case "employees": result = await supabase.rpc("itudoo_ai_employee_summary", args); break;
        case "cash": result = await supabase.rpc("itudoo_ai_cash_summary", args); break;
        case "profit": result = await supabase.rpc("itudoo_ai_profit_summary", args); break;
        case "all": result = await supabase.rpc("itudoo_ai_business_report", args); break;
      }
      if (result.error) throw result.error;
      return { id: crypto.randomUUID(), topic, from, to, question, data: result.data, replyLanguage };
    },
    onSuccess: (answer) => {
      setAnswers((previous) => [answer, ...previous].slice(0, 25));
      if (answer.question && !answer.supplierName && !answer.productName && (!pilot || ["sales","cash","expenses"].includes(answer.topic))) explain.mutate(answer);
    },
  });

  const receivePhase1=(result:Phase1Route,command:Phase1Command)=>{
    const {message:question,locale}=command;
    if(result.intent==="report"&&result.topic&&result.from&&result.to){
      const key=result.topic;
      const topic=key==="product_sales"?"sales":key==="supplier"?"suppliers":key as Topic;
      if(!["sales","stock","suppliers","cash","expenses","customer_debt","employees","profit","all"].includes(topic))return;
      lookup.mutate({topic,from:result.from,to:result.to,question,replyLanguage:locale,
        ...(key==="product_sales"&&result.name?{productName:result.name}:key==="supplier"&&result.name?{supplierName:result.name}:{})});
      return;
    }
    if(result.intent==="pdf"){
      documentRequest.mutate({window:{from:result.from??null,to:result.to??null},locale,question,id:crypto.randomUUID(),epoch:documentGeneration.current});
      return;
    }
    const answer=result.intent==="clarify" ? phase1Clarification(result.message,locale)
      : result.message?.trim()||phase1Text(result.intent==="unsupported"?"unsupported":"shortClarify",locale);
    setAgentTurns(rows=>[...rows,{question,answer,locale}].slice(-12));
  };
  const routeQuestion=(message:string,allowAgent=true)=>{
    const detected=pilot?inferAiLanguage(message,language):language;
    if(pilot&&message.trim())applyLanguage(detected);
    setPdfNotice(null);
    if(phase1&&allowAgent&&(message.trim()||photo)){
      if(phase1Busy||agentBusy)return;
      setPhase1Command({id:crypto.randomUUID(),message:message.trim(),photo,locale:detected});
      setPhoto(null);setQuestion("");setClarify(false);setAwaitingPhoto("");setReceipt(null);setFollowup(false);
      if(attachment.current)attachment.current.value="";
      if(transcriptReady)setVoiceSubmitted(true);
      return;
    }
    const manualStock=explicitStockRequest(message);
    const normalized=message.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
    const stockIntent=!!manualStock||(/\b(?:stock|estoque|inventario|inventory)\b/.test(normalized)&&
      /\b(?:adiciona\w*|acrescenta\w*|somar|ajout\w*|add|increase)\b/.test(normalized)&&
      !/\b(?:recibo|nota fiscal|fatura|receipt|invoice|facture|comprovativo|comprei|paid|achete)\b/.test(normalized));
    if(pilotStatus?.agent&&allowAgent&&!photo&&!followup&&!awaitingPhoto&&message.trim()&&(stockIntent||receiptMessage(message,false)==="report")){
      if(agentBusy||lookup.isPending||documentRequest.isPending)return;
      setAgentBusy(true);setClarify(false);setQuestion("");
      if(transcriptReady)setVoiceSubmitted(true);
      const epoch=documentGeneration.current;
      const remember=(answer:string)=>{agentHistory.current=[...agentHistory.current,
        {role:"user" as const,content:message.trim()},{role:"assistant" as const,content:answer}].slice(-8);};
      void (async()=>{
        try{
          const result=await supabase.functions.invoke("itudoo-ai-ledger",{body:{action:"agent",businessId,locale:detected,message:message.trim(),history:agentHistory.current}});
          if(epoch!==documentGeneration.current)return;
          const v=result.data;
          if(result.error||!v)throw new Error("agent");
          if(v.kind==="pdf"){
            remember("sales_pdf; from "+String(v.from)+"; to "+String(v.to));
            documentRequest.mutate({window:{from:v.from,to:v.to},question:message,locale:detected,id:crypto.randomUUID(),epoch});
          }else if(v.kind==="stock_action"){
            presentStock(v,message,detected);
          }else if(v.kind==="report"){
            const named=v.topic==="product_sales"||v.topic==="supplier";
            if(named&&!v.name)throw new Error("agent");
            const topic:Topic=v.topic==="product_sales"?"sales":v.topic==="supplier"?"suppliers":v.topic;
            remember("restaurant_report; topic "+String(v.topic)+"; from "+String(v.from)+"; to "+String(v.to)+"; name "+String(v.name??""));
            lookup.mutate({topic,from:v.from,to:v.to,question:message,replyLanguage:detected,
              ...(v.topic==="product_sales"?{productName:v.name}:v.topic==="supplier"?{supplierName:v.name}:{})});
          }else if(v.kind==="reply"&&typeof v.text==="string"){
            remember(v.text);setAgentTurns(prev=>[...prev,{question:message,answer:v.text,locale:detected}].slice(-12));
          }else if(v.kind==="clarify"){
            const answer=aiText(detected,"clarify");remember(answer);setAgentTurns(prev=>[...prev,{question:message,answer,locale:detected}].slice(-12));
          }else throw new Error("agent");
        }catch{
          if(epoch===documentGeneration.current){
            const explicit=explicitStockRequest(message);
            if(explicit){
              try{
                const prepared=await supabase.functions.invoke("itudoo-ai-ledger",{body:{...explicit,action:"stock_prepare",stockAction:explicit.action,businessId}});
                if(prepared.error||!prepared.data)throw new Error("stock");
                if(epoch===documentGeneration.current)presentStock(prepared.data,message,detected);
              }catch{if(epoch===documentGeneration.current)setAgentTurns(prev=>[...prev,{question:message,answer:aiText(detected,"stockFail"),locale:detected}].slice(-12));}
              return;
            }
            const known=!!soldProductQuestion(message)||!!salesPdfWindow(message,day)||!!resolveQuestion(message,day,{topic:"all",from,to});
            if(known)routeQuestion(message,false);
            else setAgentTurns(prev=>[...prev,{question:message,answer:aiText(detected,"agentUnavailable"),locale:detected}].slice(-12));
          }
        }finally{if(epoch===documentGeneration.current)setAgentBusy(false);}
      })();
      return;
    }
    if(pilot){
      const pdf=!photo&&salesPdfWindow(message,day);
      if(pdf==="clarify"){setClarify(false);setPdfNotice({text:pdfTerms(detected).dateError,locale:detected});return}
      if(pdf){
        setClarify(false);setQuestion("");
        documentRequest.mutate({window:pdf,question:message,locale:detected,id:crypto.randomUUID(),epoch:documentGeneration.current});
        return;
      }
      const route = receiptMessage(message, !!photo, followup && !!receipt);
      if (route === "wait_for_photo") {
        setAwaitingPhoto(message.trim()); setQuestion(""); setFollowup(false); setClarify(false);
        return;
      }
      if (route === "receipt") {
        const detail = [awaitingPhoto,followup ? receipt?.note : "",message.trim()].filter(Boolean).join("\n").slice(0,2500);
        if(transcriptReady)setVoiceSubmitted(true);
        setReceipt({id:++receiptId.current,note:detail,photo:photo ?? (followup ? receipt?.photo ?? null : null),locale:detected});
        setPhoto(null); if (attachment.current) attachment.current.value="";
        setAwaitingPhoto(""); setFollowup(false); setClarify(false); setQuestion("");
        return;
      }
    }
    if (!valid || lookup.isPending || !message.trim()) return;
    const productName=pilot?soldProductQuestion(message):undefined;
    if(productName===null){setClarify(false);setPdfNotice({text:aiText(detected,"askProduct"),locale:detected});return;}
    const supplierName=pilot&&!productName?namedSupplier(message):undefined;
    const intent=resolveQuestion(productName?"vendas "+message:supplierName?"fornecedor "+message:message,day,{topic:"all",from,to},answers[0]);
    if(pilot&&!supplierName&&/\b(?:(?:este|esse) fornecedor|ce fournisseur|this supplier)\b/i.test(message)){setClarify(true);return}
    setClarify(!intent);
    if(!intent)return;
    if(transcriptReady)setVoiceSubmitted(true);
    lookup.mutate({...intent,question:message.trim(),supplierName,productName,replyLanguage:detected});
    setQuestion("");
  };
  const submitQuestion=(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(transcription.isPending||documentRequest.isPending||agentBusy||phase1Busy)return;
    if(pilot&&voice.clip&&!transcriptReady&&!voiceSubmitted){
      setVoiceError(false);transcription.mutate({clip:voice.clip,epoch:voiceEpoch.current,send:true});return;
    }
    routeQuestion(question);
  };

  const explain = useMutation({
    mutationFn: async (answer: Answer) => {
      const { topic, from, to } = answer;
      const { data, error } = await supabase.functions.invoke<{ text?: string }>(pilot?"itudoo-ai-ledger":"itudoo-ai-explain", {
        body: { ...(pilot?{action:"explain_summary"}:{}),businessId, topic, from, to, locale: pilot ? (answer.replyLanguage??language) : i18n.resolvedLanguage ?? i18n.language },
      });
      if (error) throw error;
      return { id: answer.id, text: data?.text };
    },
    onSuccess: ({ id, text }) => {
      if (text) setAnswers((previous) => previous.map((answer) => answer.id === id ? { ...answer, explanation: text } : answer));
    },
  });

  const salesBreakdown = (answer: Answer) => {
    const rows = record(record(answer.data).sales_breakdown).daily;
    if (!Array.isArray(rows) || !rows.length) return null;
    const values = rows.map(record);
    const top = Math.max(1, ...values.map((row) => typeof row.revenue === "number" ? row.revenue : 0));
    return <section className="rounded-lg border bg-card p-3">
      <h3 className="font-semibold">{t("itudooAi.dailySales")}</h3>
      <ul className="mt-2 space-y-2 text-sm">
        {values.map((row) => typeof row.day === "string" && typeof row.revenue === "number" &&
          <li key={row.day} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
            <span>{row.day}</span>
            <div className="h-2 rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full bg-primary" style={{ width: `${100 * Math.max(row.revenue, 0) / top}%` }} />
            </div>
            <span className="tabular-nums">{formatCFA(row.revenue)}</span>
          </li>)}
      </ul>
    </section>;
  };

  const firstFacts=(answer:Answer)=>{
    if(answer.topic==="all"||answer.productName||answer.supplierName)return null;
    const source=record(answer.data);
    const labels=i18n.getFixedT(answer.replyLanguage??language);
    const fields=Object.entries(modules[answer.topic]).flatMap(([key,format])=>{
      const value=source[key];
      return typeof value==="number" ? [labels(`itudooAi.${key}`)+": "+(format==="money"?formatCFA(value):formatCount.format(value))]:[];
    });
    return fields.length ? fields.slice(0,2).join(" · ")+ "." : null;
  };
  const display = (answer: Answer, topic: keyof typeof modules) => {
    const data = record(answer.topic === "all" ? record(answer.data)[topic] : answer.data);
    if (answer.productName) {
      const own=(key:keyof typeof aiCopy)=>aiText(answer.replyLanguage??language,key);
      const items=Array.isArray(data.items)?data.items.map(record):[];
      const separate=items.filter(item=>!String(item.name).includes("+"));
      const combo=items.filter(item=>String(item.name).includes("+"));
      const reliable=items.length<=20&&items.every(item=>typeof item.quantity==="number");
      const sum=(rows:typeof items)=>rows.reduce((acc,row)=>acc+Number(row.quantity),0);
      return <section className="text-sm leading-relaxed" key={topic}>
        {!items.length ? <p>{own("missingProduct")}</p> :
          <><p>{reliable?<><strong>{formatCount.format(sum(separate))}</strong> {own("saleUnitsSentence")} <strong>{answer.productName}</strong>{combo.length>0&&<>. <strong>{formatCount.format(sum(combo))}</strong> {own("saleCombosSentence")}</>}.</>:own("saleNoCompleteTotal")}</p>
          <details className="mt-3 rounded-xl border bg-white/65 px-3 py-2">
            <summary className="cursor-pointer font-medium">{own("showDetails")}</summary>
            <dl className="mt-2 space-y-1">{items.slice(0,20).map((item,i)=><div key={i} className="flex justify-between gap-3">
              <dt>{String(item.name)}</dt><dd>{typeof item.quantity==="number"?formatCount.format(item.quantity):own("quantityUnknown")}</dd>
            </div>)}</dl>
            {items.length>20 && <p>{own("askProduct")}</p>}
            <p className="mt-2 text-xs text-muted-foreground">{own("soldUnitsNote")}</p>
          </details></>}
      </section>;
    }
    if (answer.supplierName && data.matched !== true) return <p className="text-sm" role="status">{l("missingSupplier")} «{answer.supplierName}».</p>;
    const outOfStock = topic === "stock" && Array.isArray(data.out_of_stock_items) ? data.out_of_stock_items : [];
    return <section key={topic} className="rounded-lg border bg-card p-3">
      <h3 className="font-semibold">{typeof data.supplier_name === "string" ? data.supplier_name : t(`itudooAi.${topic}`)}</h3>
      <dl className="mt-2 space-y-1 text-sm">
        {Object.entries(modules[topic]).map(([metric, kind]) => {
          const value = data[metric];
          return <div key={metric} className="flex justify-between gap-2">
            <dt>{t(`itudooAi.${metric}`)}</dt>
            <dd className="shrink-0 font-medium tabular-nums">{typeof value !== "number" ? t("itudooAi.unavailable")
              : kind === "money" ? formatCFA(value) : formatCount.format(value)}</dd>
          </div>;
        })}
      </dl>
      {!!outOfStock.length && <div className="mt-2 text-sm"><p className="font-medium">{l("stockList")}</p>
        <ul className="list-inside list-disc">{outOfStock.map(record).filter(item=>typeof item.name === "string").map((item,i)=><li key={i}>{String(item.name)}</li>)}</ul>
        {data.out_of_stock_list_truncated === true && <p>{l("stockLimit")}</p>}
      </div>}
      {topic === "cash" && <p className="mt-2 text-xs text-muted-foreground">{t("itudooAi.cashNote")}</p>}
      {topic === "stock" && <p className="mt-2 text-xs text-muted-foreground">{t("itudooAi.stockNote")}</p>}
    </section>;
  };

  useEffect(() => {
    const thread = conversation.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [answers, documents, agentTurns, stockChanges, agentBusy, documentRequest.isPending, pdfNotice, lookup.isPending, lookup.isError, clarify, receipt, awaitingPhoto, followup]);

  const hasConversation=!!(answers.length || documents.length || documentRequest.isPending || receipt || awaitingPhoto || lookup.isPending || agentBusy || agentTurns.length || stockChanges.length || pdfNotice);
  const centered=pilot&&!hasConversation;
  const suggestions = [
    { topic: "sales", key: "suggestSales" },
    { topic: "stock", key: "suggestStock" },
    { topic: "customer_debt", key: "suggestDebts" },
  ] as const;

  return <section lang={pilot?language:undefined} className={pilot ? "mx-auto max-w-[840px] space-y-3 text-stone-950" : "mx-auto max-w-5xl space-y-3"}>
    <header className="flex flex-wrap items-center justify-between gap-3 px-1 pb-1">
      {!embedded && <h2 className="flex items-center gap-2 text-2xl font-semibold">
        <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />iTudoo AI
      </h2>}
      <div className="flex flex-wrap items-center gap-2">
        {pilot && <span className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-sm text-orange-950">{pdfTerms(language).auto}</span>}
        {!pilot && <RestaurantAiWhatsApp businessId={businessId} />}
        {(!!answers.length || !!documents.length || !!receipt || !!awaitingPhoto || agentTurns.length>0 || stockChanges.length>0) && <Button type="button" variant="ghost" className="gap-2" disabled={lookup.isPending}
          onClick={() => { voiceEpoch.current++; documentGeneration.current++;live.stop();agentHistory.current=[];setAgentTurns([]);setStockChanges([]);setPhase1Command(null);setAgentBusy(false);setDocuments([]);setPdfNotice(null);voice.reset(); setTranscriptReady(false); setVoiceSubmitted(false); setVoiceError(false); setAnswers([]); setQuestion(""); setReceipt(null); setPhoto(null); setAwaitingPhoto(""); setFollowup(false); if(attachment.current) attachment.current.value=""; setClarify(false); lookup.reset(); }}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" />{t("itudooAi.newConversation")}
        </Button>}
      </div>
    </header>
    <div className={pilot ? "flex min-w-0 flex-col gap-3" : "overflow-hidden rounded-2xl border bg-card shadow-sm"}>
      <div className={pilot?centered?"min-w-0":"min-w-0 rounded-3xl bg-white/70":"min-w-0"}>
      {pilot && !centered && <h2 className="sr-only">{l("conversation")}</h2>}
      <div ref={conversation} className={centered ? "flex min-h-[24dvh] flex-col justify-end px-3 pb-4 pt-8 sm:min-h-[37dvh] sm:px-6" : pilot ? "max-h-[54dvh] min-h-32 space-y-5 overflow-y-auto px-3 py-5 sm:px-6" : "max-h-[55dvh] min-h-72 space-y-5 overflow-y-auto px-4 py-6 sm:min-h-96 sm:px-8"}
        aria-live="polite">
        {!answers.length && !agentTurns.length && !stockChanges.length && !agentBusy && !documents.length && !documentRequest.isPending && !receipt && !awaitingPhoto && <div className={pilot?"mx-auto flex max-w-3xl flex-col items-center justify-center gap-3 text-center":"mx-auto flex min-h-56 max-w-lg flex-col items-center justify-center gap-4 text-center sm:min-h-72"}>
          <div className="rounded-2xl bg-primary/10 p-3 text-primary"><Sparkles className="h-6 w-6" aria-hidden="true" /></div>
          <h3 className={pilot?"text-balance text-[clamp(1.7rem,5vw,3rem)] font-semibold leading-[1.12] tracking-tight":"text-xl font-semibold sm:text-2xl"}>{pilot?l("assistantWelcome")+(businessName?" "+businessName+"?":"?"):t("itudooAi.greeting")}</h3>
          {!pilot && <div className="flex flex-wrap justify-center gap-2">
            {suggestions.map(({ topic, key }) => <Button key={topic} type="button" variant="outline" size="sm"
              className="h-auto min-h-9 whitespace-normal" disabled={lookup.isPending} onClick={() => {
                setClarify(false);
                lookup.mutate({ topic, from: day, to: day, question: t(`itudooAi.${key}`) });
              }}>{t(`itudooAi.${key}`)}</Button>)}
            {pilot && <Button type="button" variant="outline" size="sm" onClick={()=>routeQuestion(pdfTerms(language).example)}><FileDown className="mr-2 size-4" aria-hidden="true"/>{pdfTerms(language).example}</Button>}
          </div>}
        </div>}
      {[...answers].reverse().map((answer) => <article key={answer.id} className="space-y-2">
        {answer.question && <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl rounded-br-sm bg-primary/10 px-4 py-2 text-sm">{answer.question}</p>}
        <h3 className="text-sm font-semibold">{t(`itudooAi.${answer.topic}`)}
          {answer.topic !== "stock" && ` · ${answer.from} — ${answer.to}`}</h3>
        {answer.topic === "all" && <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <p>{t("itudooAi.previousSales")} · {cfaOrUnavailable(record(record(answer.data).previous_sales).recorded_sales)}</p>
          {Number(record(record(answer.data).alerts).out_of_stock) > 0 && <p>{t("itudooAi.stockAlert")}</p>}
          {Number(record(record(answer.data).alerts).overdue_debts) > 0 && <p>{t("itudooAi.debtAlert")}</p>}
          {Number(record(record(answer.data).alerts).sales_without_cost) > 0 && <p>{t("itudooAi.costAlert")}</p>}
        </div>}
        {answer.topic === "all" && salesBreakdown(answer)}
        {answer.explanation ? <p className={pilot?"whitespace-pre-line text-sm leading-relaxed":"whitespace-pre-line rounded-lg border bg-muted/40 p-3 text-sm"}>{answer.explanation}</p> : pilot && firstFacts(answer) && <p className="text-sm leading-relaxed">{firstFacts(answer)}</p>}
        {pilot && !answer.productName && !!(answer.explanation||firstFacts(answer)) ? <details className="max-w-xl rounded-xl border bg-white/65 p-3">
          <summary className="cursor-pointer text-sm font-medium">{aiText(answer.replyLanguage??language,"showDetails")}</summary>
          <div className="mt-2">{answer.topic === "all" ? (Object.keys(modules) as (keyof typeof modules)[]).map(topic=>display(answer,topic)):display(answer,answer.topic)}</div>
        </details> : <div className={answer.topic === "all" ? "grid gap-2 md:grid-cols-2" : "max-w-xl"}>
          {answer.topic === "all" ? (Object.keys(modules) as (keyof typeof modules)[]).map((topic) => display(answer, topic))
            : display(answer, answer.topic)}
        </div>}
      </article>)}
        {documents.map(doc=><article key={doc.id} lang={doc.locale} className="space-y-2">
          <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl bg-orange-50 px-4 py-2 text-sm">{doc.question}</p>
          <div className="rounded-xl border border-orange-200 bg-orange-50/40 p-4">
            <p className="font-medium">{pdfTerms(doc.locale).ready}</p>
            {doc.fictitious && <p className="mt-1 text-xs text-stone-600">{pdfTerms(doc.locale).demo}</p>}
            <Button variant="outline" className="mt-3" type="button" onClick={()=>{
              const url=URL.createObjectURL(doc.file);const link=document.createElement("a");
              link.href=url;link.download=(doc.fictitious?"iTudoo-demo-":"iTudoo-")+({pt:"vendas",fr:"ventes",en:"sales"}[doc.locale])+".pdf";
              document.body.append(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),10000);
            }}><FileDown className="mr-2 size-4" aria-hidden="true"/>{pdfTerms(doc.locale).download}</Button>
          </div>
        </article>)}
        {stockChanges.map(p=><article key={p.id} lang={p.locale} className="space-y-3">
          <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl bg-orange-50 px-4 py-2 text-sm">{p.question}</p>
          <div className="max-w-xl rounded-2xl border border-orange-200 bg-white px-4 py-3 text-sm space-y-2">
            <h3 className="font-semibold">{aiText(p.locale,p.action==="add_stock"?"stockReview":"stockRename")}</h3>
            <p>{p.action==="add_stock"?<>{p.name}: <strong>{p.before} → {p.after} {p.unit}</strong> (+{p.amount})</>:<><strong>{p.name} → {p.newName}</strong></>}</p>
            <p>{aiText(p.locale,p.action==="add_stock"?"stockOnlyAdjustment":"stockOnlyName")}</p>
            {p.linkedMenuStock && <p className="text-orange-900">{aiText(p.locale,"stockLinked")}</p>}
            {p.state ? <p role="status" className="font-medium">{aiText(p.locale,p.state==="applied"?"stockApplied":p.state==="discarded"?"stockDiscarded":"stockFresh")}</p>
              : <div className="flex flex-wrap gap-2 pt-1">
                <Button type="button" size="sm" onClick={()=>void applyStock(p)} disabled={!!stockApplying}>{aiText(p.locale,"confirm")}</Button>
                <Button type="button" size="sm" variant="ghost" disabled={!!stockApplying} onClick={()=>setStockChanges(rows=>rows.map(row=>row.id===p.id?{...row,state:"discarded"}:row))}>{aiText(p.locale,"remove")}</Button>
              </div>}
          </div>
        </article>)}
        {agentTurns.map(turn=><article key={turn.question+turn.answer} lang={turn.locale} className="space-y-2">
          <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl bg-orange-50 px-4 py-2 text-sm">{turn.question}</p>
          <p className="max-w-[88%] whitespace-pre-wrap rounded-2xl bg-white px-4 py-3 text-sm">{turn.answer}</p>
        </article>)}
        {phase1&&<RestaurantAiPhase1 key={businessId} businessId={businessId} command={phase1Command} language={language} onBusy={setPhase1Busy} onPending={setPhase1Pending} onRoute={receivePhase1}/>}
        {phase1&&pilotStatus.providerBudget&&<div className="flex flex-wrap items-center gap-2 px-4 text-sm">
          {typeof pilotStatus.providerBudget.limit==="number"&&<span>{phase1Text("reserved",language)}: {((pilotStatus.providerBudget.reserved??0)/1e6).toFixed(2)} / {(pilotStatus.providerBudget.limit/1e6).toFixed(2)}</span>}
          {!pilotStatus.providerBudget.adminPaused&&<Button type="button" size="sm" variant="outline" disabled={pauseBusy} onClick={async()=>{
            setPauseBusy(true);setPauseError(false);
            try{
              const paused=!pilotStatus.providerBudget?.ownerPaused;
              const r=await supabase.functions.invoke("itudoo-ai-ledger",{body:{action:"phase1_pause",businessId,paused}});
              if(r.error||!r.data?.ok)throw new Error("pause");
              if(paused)live.stop();
              await queryClient.invalidateQueries({queryKey:["itudoo-ai-ledger",businessId]});
            }catch{setPauseError(true);}finally{setPauseBusy(false);}
          }}>{phase1Text(pilotStatus.providerBudget.ownerPaused?"resume":"pause",language)}</Button>}
          {pauseError&&<p role="alert">{phase1Text("failed",language)}</p>}
        </div>}
        {phase1&&pilotStatus.providerBudget?.blocked&&<p role="status" className="px-4 text-sm">{phase1Text("paused",language)}</p>}
        {phase1&&pilotStatus.providerBudget?.warning&&!pilotStatus.providerBudget.blocked&&<p role="status" className="px-4 text-sm">{phase1Text("warning",language)}</p>}
        {agentBusy&&<p role="status" className="px-4 py-2 text-sm">{l("thinking")}</p>}
        {documentRequest.isPending&&<p role="status" className="text-sm">{t("common.loading")}</p>}
        {pdfNotice&&<p role="status" className="text-sm" lang={pdfNotice.locale}>{pdfNotice.text}</p>}
        {pilot && voiceSubmitted && voiceUrl && <div className="ml-auto max-w-[92%] space-y-2 rounded-xl bg-orange-50 p-3 text-sm">
          <audio controls preload="metadata" className="w-full" src={voiceUrl} aria-label={l("record")} />
          <p className="break-words"><strong>{l("transcription")}: </strong>{voiceText}</p>
        </div>}
        {pilot && receipt && (receipt.note!==voiceText || !voiceSubmitted || !!receipt.photo) && <article className="ml-auto max-w-[90%] space-y-1 rounded-xl bg-orange-100 px-3 py-2 text-sm break-words">
          {receipt.note && <p>{receipt.note}</p>}
          {receipt.photo && <p>{l("photo")}: {receipt.photo.name}</p>}
        </article>}
        {awaitingPhoto && <article className="space-y-2 text-sm">
          <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-primary/10 px-3 py-2">{awaitingPhoto}</p>
          <p>{l("waitPhoto")}</p>
        </article>}
        {clarify && <p role="status" className="text-sm">{pilot ? l("clarify") : t("itudooAi.clarify")}</p>}
        {lookup.isPending && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
        {lookup.isError && <p role="alert" className="text-sm text-destructive">{t("cashier.loadFailed")}</p>}
        {pilot && receipt && <RestaurantAiLedger businessId={businessId} request={receipt} language={language}
          onFollowup={setFollowup} onCorrect={()=>{setFollowup(true);questionField.current?.focus()}} />}
      </div>
      </div>
      <div className={pilot?"min-w-0 rounded-3xl border border-stone-200 bg-white shadow-[0_12px_30px_rgba(70,43,18,.09)]":"min-w-0"}>
      {photo && <p className="px-3 pt-2 text-xs">{l("photo")}: {photo.name}. {l("photoDisclosure")} <Button type="button" size="sm" variant="ghost" onClick={()=>{setPhoto(null);if(attachment.current) attachment.current.value="";}}>{l("remove")}</Button></p>}
      {(pilotStatus?.realtime||pilotStatus?.demo) && <div className="flex flex-wrap items-center gap-2 px-4 pt-2">
        <Button type="button" variant="outline" size="sm" disabled={!!pilotStatus?.demo||voice.status!=="idle"}
          onClick={()=>{if(live.status==="live"||live.status==="connecting")live.stop();else void live.start()}}>
          <PhoneCall className="mr-2 size-4" aria-hidden="true"/>{live.status==="live"||live.status==="connecting"?liveWords[1]:liveWords[0]}
        </Button>
        <span role="status" className="text-sm text-stone-700">{pilotStatus?.demo?liveWords[5]:live.status==="connecting"?liveWords[2]:live.status==="live"&&!live.issue?l(live.phase):live.status==="ended"?l("voiceEnded"):""}</span>
        {live.soundBlocked && <Button type="button" size="sm" variant="outline" onClick={()=>void live.enableSound()}>{l("enableSpeaker")}</Button>}
        {live.issue && <p role={live.status==="error"?"alert":"status"} className="text-xs text-orange-900">{l(({
          limit:"voiceLimit", microphone:"voiceMicrophone", network:"voiceNetwork", startup:"voiceStartup",
          no_reply:"voiceNoReply", provider:"voiceProvider", response_length:"voiceLength",
        } as const)[live.issue])}</p>}
      </div>}
      {pilotStatus?.realtime && !pilotStatus.demo && <p className="px-4 pt-1 text-xs text-stone-600">{l("liveDisclosure")}</p>}
      {pilot && voice.status==="recording" && <p className="px-4 py-2 text-sm font-medium" role="status"><span aria-hidden="true">● </span>{l("recording")}</p>}
      {pilot && !voiceSubmitted && voiceUrl && <div className="space-y-2 bg-orange-50 px-4 py-3 text-sm">
        <audio controls preload="metadata" className="w-full" src={voiceUrl} aria-label={l("record")} />
        <div className="flex flex-wrap items-center gap-2">
          {!transcriptReady && <Button type="button" size="sm" variant="outline" disabled={transcription.isPending||!voice.clip}
            onClick={()=>{if(voice.clip){setVoiceError(false);transcription.mutate({clip:voice.clip,epoch:voiceEpoch.current})}}}>
            {transcription.isPending?l("transcribing"):l("transcribe")}</Button>}
          <Button type="button" size="sm" variant="ghost" onClick={()=>{voiceEpoch.current++;voice.reset();setVoiceError(false);setTranscriptReady(false);setVoiceSubmitted(false)}}>{l("remove")}</Button>
        </div>
        {transcriptReady && <div className="rounded-lg bg-white p-2"><strong>{l("transcription")}</strong><p className="break-words">{voiceText}</p></div>}
        <p>{transcriptReady?l("editTranscript"):l("audioDisclosure")}</p>
      </div>}
      {pilot && (voice.problem || voiceError) && <p role="status" className="px-4 py-2 text-sm">{l(voice.problem??"transcriptionError")}</p>}
      {pilotStatus?.agent && <p className="px-4 pt-1 text-[11px] text-stone-500">{l("agentDisclosure")}</p>}
      <form className={pilot?"flex flex-wrap items-center gap-2 p-3 sm:p-4":"flex items-center gap-2 border-t bg-muted/25 p-3 sm:p-4"} onSubmit={submitQuestion}>
        {pilot && <>
          <input type="file" ref={attachment} className="hidden" accept="image/jpeg,image/png,image/webp" onChange={e=>setPhoto(e.target.files?.[0]??null)} />
          <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0" aria-label={l("attach")}
            onClick={()=>attachment.current?.click()}><Paperclip className="h-5 w-5" aria-hidden="true" /></Button>
        </>}
        <Input ref={questionField} className={pilot?"order-first h-11 w-full basis-full border-0 bg-transparent px-1 shadow-none focus-visible:ring-0":"h-11 min-w-0 rounded-xl bg-background"} aria-label={pilot&&transcriptReady&&!voiceSubmitted?l("transcription"):t("itudooAi.question")}
          placeholder={phase1?phase1Text("composer",language):pilot?l("composer"):t("itudooAi.question")} maxLength={pilot?2500:300} value={question} onChange={(event) => setQuestion(event.target.value)} />
        {pilot && <Button type="button" variant="outline" className="h-11 shrink-0 gap-2 px-3" aria-label={l(voice.status==="recording"?"stop":"record")}
          disabled={voice.status==="requesting"||transcription.isPending||live.status==="live"||live.status==="connecting"}
          onClick={()=>{if(voice.status==="recording")voice.stop();else{voiceEpoch.current++;setTranscriptReady(false);setVoiceSubmitted(false);setVoiceError(false);void voice.start()}}}>
          {voice.status==="recording"?<Square className="size-4"/>:<Mic className="size-4"/>}<span className="hidden xl:inline">{l(voice.status==="recording"?"stop":"record")}</span>
        </Button>}
        <Button type="submit" size="icon" className={pilot?"ml-auto h-11 w-11 shrink-0 rounded-xl bg-[#ff7a00] text-stone-950 hover:bg-orange-400":"h-11 w-11 shrink-0 rounded-xl"} aria-label={t("itudooAi.ask")}
          disabled={(!question.trim() && !photo && !(pilot&&voice.clip&&!voiceSubmitted&&!transcriptReady)) || lookup.isPending || agentBusy || documentRequest.isPending || voice.status!=="idle" || transcription.isPending}><ArrowUp className="h-5 w-5" aria-hidden="true" /></Button>
      </form>
      </div>
      {centered && <div className="grid gap-2 sm:grid-cols-2">
        {[...suggestions.map(({key})=>t(`itudooAi.${key}`)),pdfTerms(language).example].map((prompt)=><button
          type="button" key={prompt} className="flex min-h-14 items-center gap-3 rounded-2xl border border-stone-200/80 bg-white/75 px-4 py-3 text-left text-sm font-medium transition hover:border-orange-300 hover:bg-white"
          onClick={()=>routeQuestion(prompt)}><Sparkles className="size-4 shrink-0 text-orange-700" aria-hidden="true"/>{prompt}</button>)}
      </div>}
    </div>
    <details className={pilot?"rounded-xl px-3 py-2 text-sm text-stone-600":"rounded-xl border bg-card px-4 py-3"}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />{t("itudooAi.reportsAndDates")}
        <span aria-hidden="true" className="ml-auto text-muted-foreground">⌄</span>
      </summary>
      <form className="mt-3 grid items-end gap-2 sm:grid-cols-[1fr_1fr_1.5fr_auto]" onSubmit={(event) => {
        event.preventDefault();
        if (valid && !lookup.isPending) { setClarify(false); lookup.mutate({ topic: reportTopic, from, to }); }
      }}>
        <label className="min-w-0 text-sm">{t("itudooAi.from")}<Input type="date" value={from} max={to || day} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="min-w-0 text-sm">{t("itudooAi.to")}<Input type="date" value={to} min={from} max={day} onChange={(event) => setTo(event.target.value)} /></label>
        <label className="min-w-0 text-sm">{t("itudooAi.reportType")}
          <select className="block h-10 w-full rounded-md border bg-background px-2" value={reportTopic} onChange={(event) => setReportTopic(event.target.value as Topic)}>
            {(["all", ...Object.keys(modules)] as Topic[]).map((topic) => <option key={topic} value={topic}>{t(`itudooAi.${topic}`)}</option>)}
          </select>
        </label>
        <Button type="submit" variant="outline" disabled={!valid || lookup.isPending}>{t("itudooAi.viewReport")}</Button>
      </form>
      {!valid && <p role="alert" className="mt-2 text-sm">{t("restaurantCompact.rangeError")}</p>}
    </details>
  </section>;
}
