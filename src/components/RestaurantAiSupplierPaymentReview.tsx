import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCFA } from "@/lib/format";
import type { AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

export type AiSupplierInvoice = {
  id: string;
  supplierId: string;
  supplierName: string;
  purchasedOn: string;
  balance: number;
};

export type AiSupplierPaymentCommand = {
  p_business_id: string;
  p_supplier_id: string;
  p_purchase_id: string;
  p_request_id: string;
  p_amount: number;
  p_method: "cash" | "orange_money";
  p_expected_balance: number;
  p_already_paid: true;
};
export type AiSupplierPaymentResult =
  | { status: "recorded"; id: string; balance_after_recording: number }
  | { status: "stale" };

const words = {
  pt: {
    title: "Rever pagamento a fornecedor", help: "Só regista dinheiro que já foi pago. Não envia dinheiro, não altera o stock e só reduz a dívida da compra selecionada.",
    invoice: "Compra do fornecedor", choose: "Selecionar compra", balance: "Saldo antes do registo", after: "Saldo depois do registo", amount: "Valor pago (FCFA)", method: "Método de pagamento",
    cash: "Dinheiro", orange: "Orange Money", methodChoose: "Selecionar método", paid: "Confirmo que este montante já foi pago ao fornecedor.",
    confirm: "Confirmar registo", retry: "Tentar novamente", busy: "A confirmar…", uncertain: "Não foi possível confirmar o resultado. Tenta novamente com a mesma referência, sem criar outro registo.",
    changed: "O saldo da compra mudou. Volta a consultar esta compra antes de confirmar.", refresh: "Rever saldo atualizado", saved: "Pagamento registado.",
  },
  fr: {
    title: "Vérifier le paiement fournisseur", help: "Enregistre uniquement un paiement déjà effectué. Aucun transfert ni changement de stock. Seule la dette de l’achat sélectionné diminue.",
    invoice: "Achat fournisseur", choose: "Sélectionner l’achat", balance: "Solde avant enregistrement", after: "Solde après enregistrement", amount: "Montant payé (FCFA)", method: "Mode de paiement",
    cash: "Espèces", orange: "Orange Money", methodChoose: "Sélectionner le mode", paid: "Je confirme que cette somme a déjà été versée au fournisseur.",
    confirm: "Confirmer l’enregistrement", retry: "Réessayer", busy: "Confirmation…", uncertain: "Le résultat n’a pas été confirmé. Réessaie avec la même référence, sans créer un autre enregistrement.",
    changed: "Le solde de l’achat a changé. Consulte à nouveau cet achat avant de confirmer.", refresh: "Revoir le solde à jour", saved: "Paiement enregistré.",
  },
  en: {
    title: "Review supplier payment", help: "Record money already paid. This does not send money or change inventory. It only reduces the balance of the selected purchase.",
    invoice: "Supplier purchase", choose: "Select purchase", balance: "Balance before recording", after: "Balance after recording", amount: "Amount paid (FCFA)", method: "Payment method",
    cash: "Cash", orange: "Orange Money", methodChoose: "Select method", paid: "I confirm that this amount has already been paid to the supplier.",
    confirm: "Confirm record", retry: "Retry", busy: "Confirming…", uncertain: "Could not confirm the result. Retry with the same reference without creating another record.",
    changed: "The purchase balance changed. Review this purchase again before confirming.", refresh: "Review updated balance", saved: "Payment recorded.",
  },
} as const;

export function RestaurantAiSupplierPaymentReview({
  businessId, invoices, language, initialAmount, initialMethod, record, onRequestRefresh,
}: {
  businessId: string;
  invoices: AiSupplierInvoice[];
  language: AiLanguage;
  initialAmount?: number | null;
  initialMethod?: AiSupplierPaymentCommand["p_method"] | null;
  /** Inject the candidate owner-authenticated RPC; the component never calls it before confirmation. */
  record: (command: AiSupplierPaymentCommand) => Promise<AiSupplierPaymentResult>;
  /** Host opens a fresh, current-balance review; never retries stale parameters. */
  onRequestRefresh: () => void;
}) {
  const t = words[language];
  const [selected, setSelected] = useState("");
  const [amount, setAmount] = useState(initialAmount?.toString()??"");
  const [method, setMethod] = useState<AiSupplierPaymentCommand["p_method"] | "">(initialMethod??"");
  const [attested, setAttested] = useState(false);
  const [status, setStatus] = useState<"review" | "working" | "uncertain" | "stale" | "recorded">("review");
  const [result, setResult] = useState<Extract<AiSupplierPaymentResult, { status: "recorded" }>>();
  const running = useRef(false);
  const command = useRef<AiSupplierPaymentCommand>();
  const options = invoices.filter(x => Number.isSafeInteger(x.balance) && x.balance > 0 && x.balance <= 999999999999999);
  const invoice = options.find(x => x.id === selected);
  const value = /^\d{1,15}$/.test(amount) ? Number(amount) : 0;
  const valued = invoice !== undefined && value > 0 && value <= invoice.balance;
  const valid = valued && (method === "cash" || method === "orange_money") && attested;

  async function confirm() {
    if (running.current || (status !== "review" && status !== "uncertain")) return;
    if (!command.current) {
      if (!valid || !invoice || !method) return;
      command.current = {
        p_business_id: businessId, p_supplier_id: invoice.supplierId, p_purchase_id: invoice.id,
        p_request_id: crypto.randomUUID(), p_amount: value, p_method: method, p_expected_balance: invoice.balance, p_already_paid: true,
      };
    }
    const request = command.current;
    if (request.p_business_id !== businessId) return;
    running.current = true;
    setStatus("working");
    try {
      const outcome = await record(request);
      if (outcome.status === "stale") { setStatus("stale"); return; }
      if (outcome.status !== "recorded" || outcome.id !== request.p_request_id
        || outcome.balance_after_recording !== request.p_expected_balance - request.p_amount) throw new Error("unconfirmed");
      setResult(outcome);
      setStatus("recorded");
    } catch {
      setStatus("uncertain");
    } finally {
      running.current = false;
    }
  }
  if (result) return <p role="status">{t.saved} {t.after}: {formatCFA(result.balance_after_recording)}.</p>;
  return <form aria-label={t.title} className="grid gap-3 rounded-xl border border-orange-200 p-3" onSubmit={event => { event.preventDefault(); void confirm(); }}>
    <h3 className="font-semibold">{t.title}</h3><p>{t.help}</p>
    <fieldset className="grid gap-2" disabled={status !== "review"}>
      <label>{t.invoice} <select required value={selected} onChange={event => { setSelected(event.target.value); setAttested(false); }}>
        <option value="">{t.choose}</option>
        {options.map(x => <option key={x.id} value={x.id}>{x.supplierName} · {x.purchasedOn} · {formatCFA(x.balance)} · {x.id.slice(0,8)}</option>)}
      </select></label>
      {invoice && <p>{t.balance}: {formatCFA(invoice.balance)}</p>}
      <label>{t.amount}<Input required inputMode="numeric" value={amount} maxLength={15} onChange={event => { setAmount(event.target.value); setAttested(false); }} /></label>
      <label>{t.method} <select required value={method} onChange={event => { setMethod(event.target.value as typeof method); setAttested(false); }}>
        <option value="">{t.methodChoose}</option><option value="cash">{t.cash}</option><option value="orange_money">{t.orange}</option>
      </select></label>
      {valued && <p>{t.after}: {formatCFA(invoice.balance - value)}</p>}
      <label><input type="checkbox" checked={attested} onChange={event => setAttested(event.target.checked)} /> {t.paid}</label>
    </fieldset>
    {status === "uncertain" && <p role="alert">{t.uncertain}</p>}
    {status === "stale" ? <><p role="alert">{t.changed}</p><Button type="button" onClick={onRequestRefresh}>{t.refresh}</Button></> :
      <Button type="submit" disabled={status === "working" || (!command.current && !valid)}>
        {status === "working" ? t.busy : status === "uncertain" ? t.retry : t.confirm}
      </Button>}
  </form>;
}
