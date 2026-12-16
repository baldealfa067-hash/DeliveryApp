import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { todayInBissau } from "@/hooks/useRestaurantBusinessDay";
import { formatCFA } from "@/lib/format";
import { aiText, localMissing, type AiLanguage, type aiCopy } from "@/lib/itudoo-ai-pilot-locale";
import { missingFields, type Draft } from "../../supabase/functions/_shared/itudoo-ai-ledger-draft";

type Preview = { draft: Draft; token?: string; missing?: string[]; duplicate?: boolean; similar?: boolean; readOnly?: boolean };
export type ReceiptRequest = { id: number; note: string; photo: File | null; locale: AiLanguage };
type Entry = { id: string; kind: "purchase" | "expense"; recorded_on: string; amount: number };
export function useRestaurantAiPilotStatus(businessId: string) {
  return useQuery({
    queryKey: ["itudoo-ai-ledger", businessId], retry: false, staleTime: 60_000,
    queryFn: async () => {
      const { data } = await supabase.functions.invoke("itudoo-ai-ledger", { body: { action: "status", businessId } });
      return {enabled:data?.enabled === true,realtime:data?.realtime === true,agent:data?.agent === true,demo:data?.demo === true,phase1:data?.phase1===true,providerBudget:data?.providerBudget as {paused?:boolean;ownerPaused?:boolean;adminPaused?:boolean;blocked?:boolean;warning?:boolean;limit?:number;reserved?:number;warningPercent?:number}|undefined};
    },
  });
}
export function useRestaurantAiPilot(businessId: string) {
  const query=useRestaurantAiPilotStatus(businessId);
  return {...query,data:query.data?.enabled};
}
export const fileData = (file: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

export function RestaurantAiLedger({ businessId, request, language, onFollowup, onCorrect }: { businessId: string; request: ReceiptRequest | null; language: AiLanguage; onFollowup: (pending: boolean) => void; onCorrect: () => void }) {
  const qc = useQueryClient();
  const { data: enabled } = useRestaurantAiPilot(businessId);
  const history = useQuery({
    queryKey: ["itudoo-ai-history",businessId], enabled: !!enabled, retry: false,
    queryFn: async () => {
      const { data,error } = await supabase.functions.invoke<{entries:Entry[]}>("itudoo-ai-ledger",{body:{action:"history",businessId}});
      if (error) throw error;
      return data?.entries ?? [];
    },
  });
  const started = useRef(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<keyof typeof aiCopy|null>(null);
  const l=(key:keyof typeof aiCopy)=>aiText(language,key);
  const [editing,setEditing]=useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const draft = started.current === request?.id ? preview?.draft : undefined;
  const today = todayInBissau();
  const missing = preview?.missing ?? (draft ? missingFields(draft, today) : []);
  useEffect(() => {
    if (!enabled || !request || request.id === started.current) return;
    started.current = request.id;
    const {photo,note,locale} = request;
    setPreview(null); setMessage(null); setSaved(false); setEditing(false);
    if (photo && (photo.size > 4_000_000 || !["image/jpeg","image/png","image/webp"].includes(photo.type))) {
      setBusy(false); onFollowup(true);
      setMessage("photoError"); return;
    }
    setBusy(true);
    const id = request.id;
    (async () => {
      try {
        const image = photo ? await fileData(photo) : "";
        const {data,error} = await supabase.functions.invoke("itudoo-ai-ledger", {
          body:{action:"preview",businessId,note,photo:image,locale},
        });
        if (started.current !== id) return;
        if (data?.duplicate) {
          onFollowup(false); setMessage("duplicate"); return;
        }
        if (error || !data?.draft) throw new Error("Não consegui preparar a prévia. Confirma o ficheiro ou tenta novamente.");
        setPreview(data as Preview);
        onFollowup(!data.token && !data.readOnly && data.draft.kind !== "sales_report");
      } catch (e) {
        if (started.current === id) { onFollowup(true); setMessage("draftError"); }
      } finally { if (started.current === id) setBusy(false); }
    })();
  },[businessId,enabled,onFollowup,request]);
  if (!enabled) return null;
  const confirm = async () => {
    if (!preview?.token || !draft || missing.length || busy || saved || editing) return;
    const confirmId = started.current;
    setBusy(true); setMessage(null);
    try {
      const { data,error } = await supabase.functions.invoke("itudoo-ai-ledger", {
        body:{action:"confirm",businessId,token:preview.token},
      });
      if (error || !["saved","duplicate"].includes(data?.status)) {
        throw new Error("Não consegui confirmar. Podes tentar de novo sem duplicar o registo. Se a prévia expirou, volta a analisar.");
      }
      if (started.current === confirmId) { setSaved(true); setMessage(data.status === "duplicate" ? "duplicate" : "saved"); }
      void qc.invalidateQueries({queryKey:["itudoo-ai-history",businessId]});
      for (const name of ["restaurant-purchases", "restaurant-products", "restaurant-inventory", "restaurant-expenses", "restaurant-monthly-spending", "restaurant-operations-finance", "restaurant-station-finance"]) {
        void qc.invalidateQueries({ queryKey: [name, businessId] });
      }
    } catch (e) { if (started.current === confirmId) setMessage("saveError"); }
    finally { if (started.current === confirmId) setBusy(false); }
  };
  return <section className="min-w-0 space-y-4 rounded-2xl border border-orange-100 bg-white p-4 lg:p-6" aria-label={l("review")}>
    {busy && <p role="status" className="text-sm">{l("processing")}</p>}
    {!draft && !busy && !message && <><h3 className="font-semibold">{l("review")}</h3><p className="text-sm text-stone-600">{l("empty")}</p></>}
    {draft && <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xl font-semibold">{l(draft.kind)}</h3>
        {!saved && (draft.kind==="purchase"||draft.kind==="expense") && <span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-medium text-stone-900">{l("pending")}</span>}
      </div>
      {draft.description && <p>{draft.description}</p>}
      <div className="divide-y divide-stone-200">
        {draft.supplier && <p className="py-2">{l("supplier")}: <strong>{draft.supplier}</strong></p>}
        {draft.date && <p className="py-2">{l("date")}: <strong>{draft.date}</strong></p>}
        {draft.lines.length > 0 && <ul className="divide-y divide-stone-100">{draft.lines.map((line,i)=><li className="flex flex-wrap justify-between gap-2 py-2" key={i}>
          <span>{line.name} · {line.quantity ?? "?"} {line.unit}</span><span>{line.total == null ? l("subtotal") : formatCFA(line.total)}</span>
        </li>)}</ul>}
        {draft.amount != null && <p className="flex justify-between py-2 font-semibold"><span>{l("total")}</span><span>{formatCFA(draft.amount)}</span></p>}
        {draft.payment && <p className="py-2">{l("payment")}: <strong>{l(draft.payment)}</strong></p>}
      </div>
      {missing.length > 0 && <p role="status">{l("complete")} {missing.map(m=>localMissing(language,m)).join("; ")}.</p>}
      {preview?.similar && <p role="status" className="rounded-lg bg-orange-50 p-2">{l("duplicateHint")}</p>}
      {preview?.readOnly && <p role="status">{l("readOnlyPilot")}</p>}
      {draft.kind==="purchase" && !preview?.readOnly && !saved && <p className="text-stone-600">{l("stockConfirm")}</p>}
      {preview?.token && !missing.length && (draft.kind === "purchase" || draft.kind === "expense") &&
        <div className="grid gap-1">
          <Button type="button" className="w-full bg-[#ff7a00] font-semibold text-stone-950 hover:bg-orange-400" onClick={confirm} disabled={busy || saved || editing}>{l("confirm")}</Button>
          {!saved && <Button type="button" variant="ghost" disabled={busy} onClick={()=>{setEditing(true);onCorrect()}}>{l("correct")}</Button>}
        </div>}
    </div>}
    {message && <p className="text-sm" role="status">{l(message)}</p>}
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{l("history")}</summary>
      {history.isError && <p>{l("historyError")}</p>}
      {history.data?.length === 0 && <p>{l("noHistory")}</p>}
      {!!history.data?.length && <ul>{history.data.map(row => <li key={row.id}>
        {row.recorded_on} · {l(row.kind)} · {formatCFA(row.amount)}
      </li>)}</ul>}
    </details>
  </section>;
}
