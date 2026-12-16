import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Download, RefreshCw, Truck } from "lucide-react";
import { toast } from "sonner";
import { ImagemPrivada } from "@/components/MediaPrivada";
import { BUCKET_PRIVADO } from "@/lib/armazenamentoPrivado";
import { PanelHeader } from "@/components/PanelHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { isPasswordBreached } from "@/lib/passwordBreach";
import { nextOnlineOrderStatus, onlineOrderCsv, strongEnoughForOnlineAccount, type OnlineOrder } from "@/lib/restaurantOnlineOrders";

const PAGE_SIZE = 100;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Bissau", year: "numeric", month: "2-digit", day: "2-digit" })
  .formatToParts(new Date()).filter((p) => p.type !== "literal").map((p) => p.value).join("-");
const fetchOrders = async (day: string | null, page: number) => {
  const { data, error } = await supabase.rpc("get_my_restaurant_online_orders", { p_day: day, p_offset: page * PAGE_SIZE });
  if (error) throw error;
  return data ?? [];
};

function PasswordChange({ userId, email }: { userId: string; email: string }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!strongEnoughForOnlineAccount(password)) return toast.error(t("onlineRestaurant.passwordHint"));
    if (password !== confirm) return toast.error(t("resetPassword.passwordMismatch"));
    if (password === current) return toast.error(t("onlineRestaurant.passwordDifferent"));
    setBusy(true);
    try {
      if (await isPasswordBreached(password)) return toast.error(t("resetPassword.passwordBreached"));
      const check = await supabase.auth.signInWithPassword({ email, password: current });
      if (check.error || check.data.user?.id !== userId) return toast.error(t("onlineRestaurant.passwordCheck"));
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return toast.error(t("onlineRestaurant.errors.failed"));
      setCurrent(""); setPassword(""); setConfirm("");
      toast.success(t("resetPassword.success"));
    } catch {
      toast.error(t("onlineRestaurant.errors.failed"));
    } finally {
      setBusy(false);
    }
  }
  return <Card><CardContent className="p-4 sm:p-5">
    <details>
      <summary className="cursor-pointer font-medium">{t("onlineRestaurant.changePassword")}</summary>
      <form onSubmit={(e) => void submit(e)} className="mt-3">
        <fieldset disabled={busy} className="grid max-w-sm gap-2">
          <Label htmlFor="online-password-current">{t("onlineRestaurant.currentPassword")}</Label>
          <PasswordInput id="online-password-current" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          <Label htmlFor="online-password-new">{t("resetPassword.newPassword")}</Label>
          <PasswordInput id="online-password-new" required minLength={8} maxLength={72} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Label htmlFor="online-password-confirm">{t("resetPassword.confirmPassword")}</Label>
          <PasswordInput id="online-password-confirm" required minLength={8} maxLength={72} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <Button type="submit">{t(busy ? "common.saving" : "onlineRestaurant.changePassword")}</Button>
        </fieldset>
      </form>
    </details>
  </CardContent></Card>;
}

export default function RestaurantOnlineDashboard() {
  const { user, loading, signOut } = useAuth();
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [history, setHistory] = useState(false);
  const [date, setDate] = useState(today);
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const day = history ? date : null;
  const account = useQuery({
    queryKey: ["restaurant-online-account", user?.id], enabled: !!user, gcTime: 0, refetchInterval: 10000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_my_restaurant_online_account").maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const key = ["restaurant-online-orders", user?.id, day, page];
  const orders = useQuery({
    queryKey: key, enabled: !!user && !!account.data?.active && (!history || !!date),
    gcTime: 0, refetchInterval: 10000, queryFn: () => fetchOrders(day, page),
  });
  const advance = useMutation({
    mutationFn: async ({ id, next }: { id: string; next: string }) => {
      const { error } = await supabase.rpc("update_order_status", { p_order_id: id, p_new_status: next });
      if (error) throw error;
    },
    onSuccess: () => toast.success(t("onlineRestaurant.updated")),
    onError: () => toast.error(t("onlineRestaurant.updateFailed")),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["restaurant-online-orders", user?.id] }); },
  });
  const serviceAction = useMutation({
    mutationFn: async ({ id, review }: { id: string; review?: "validado" | "rejeitado" }) => {
      const { error } = review
        ? await supabase.rpc("review_restaurant_online_payment", { p_order_id: id, p_status: review })
        : await supabase.rpc("reoffer_delivery", { p_order_id: id });
      if (error) throw error;
    },
    onSuccess: (_result, args) => toast.success(t(args.review ? "onlineRestaurant.updated" : "orderManagement.reofferQueued")),
    onError: () => toast.error(t("onlineRestaurant.updateFailed")),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["restaurant-online-orders", user?.id] }); },
  });
  const locale = i18n.language === "kri" ? "pt-PT" : i18n.language;
  const currency = (total: number) => `${new Intl.NumberFormat(locale).format(total)} CFA`;
  const status = (value: string) => t(`orderStatus.${value}`, { defaultValue: value });
  const kind = (value: string) => t(`onlineRestaurant.kind.${value}`, { defaultValue: value });
  async function download() {
    if (exporting || !date) return;
    setExporting(true);
    try {
      const rows: OnlineOrder[] = [];
      for (let index = 0; ; index++) {
        const batch = await fetchOrders(date, index);
        rows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }
      if (!rows.length) return toast.info(t("onlineRestaurant.emptyOrders"));
      const csv = onlineOrderCsv(
        ["#", t("onlineRestaurant.date"), t("onlineRestaurant.orderType"), t("onlineRestaurant.state"), t("onlineRestaurant.total")],
        rows.map((o) => [o.order_number, o.created_at, kind(o.consumption_option), status(o.status), o.total]),
      );
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `itudoo-pedidos-${date}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error(t("onlineRestaurant.errors.failed"));
    } finally {
      setExporting(false);
    }
  }

  if (loading) return <p className="p-5">{t("common.loading")}</p>;
  if (!user) return <Navigate to="/login?mode=email" replace />;
  return <div className="min-h-screen bg-background">
    <PanelHeader onLogout={() => void signOut()} showSite={false} />
    <main className="mx-auto max-w-3xl space-y-4 p-4 pb-12 sm:p-6">
      <h1 className="text-2xl font-bold">{t("onlineRestaurant.title")}</h1>
      {account.isPending ? <p>{t("common.loading")}</p> :
        account.isError ? <Button variant="outline" onClick={() => void account.refetch()}>{t("onlineRestaurant.retry")}</Button> :
        !account.data?.active ? <Card><CardContent className="p-5">{t("onlineRestaurant.noAccess")}</CardContent></Card> :
        <>
          <p className="text-lg font-medium">{account.data.business_name}</p>
          <p className="text-sm text-muted-foreground">{t("onlineRestaurant.panelIntro")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant={history ? "outline" : "default"} aria-pressed={!history} onClick={() => { setHistory(false); setPage(0); }}>{t("onlineRestaurant.open")}</Button>
            <Button variant={history ? "default" : "outline"} aria-pressed={history} onClick={() => { setHistory(true); setPage(0); }}>{t("onlineRestaurant.history")}</Button>
            <Button variant="outline" onClick={() => void orders.refetch()} disabled={orders.isFetching || (history && !date)} aria-label={t("onlineRestaurant.refresh")}><RefreshCw className="h-4 w-4" /></Button>
          </div>
          {history && <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="online-order-date">{t("onlineRestaurant.date")}</Label>
              <Input id="online-order-date" type="date" value={date} max={today()} onChange={(e) => { setDate(e.target.value); setPage(0); }} />
            </div>
            <Button variant="outline" onClick={() => void download()} disabled={!date || exporting} className="gap-2">
              <Download className="h-4 w-4" />{t(exporting ? "common.loading" : "onlineRestaurant.download")}
            </Button>
          </div>}
          {history && !date ? null : orders.isPending ? <p>{t("common.loading")}</p>
            : orders.isError ? <p role="alert">{t("onlineRestaurant.errors.failed")}</p>
            : !orders.data.length ? <p>{t("onlineRestaurant.emptyOrders")}</p>
            : <ul className="grid gap-3">{orders.data.map((order) => {
              const next = !history && nextOnlineOrderStatus(order);
              return <li key={order.id}><Card><CardContent className="space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">#{order.order_number}</span>
                  <Badge variant="outline">{status(order.status)}</Badge>
                  <span className="ml-auto whitespace-nowrap font-semibold">{currency(order.total)}</span>
                </div>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  {order.consumption_option === "entrega" && <Truck className="h-4 w-4" />}
                  {kind(order.consumption_option)}
                </div>
                <ul className="space-y-1 text-sm">{order.items.map((item, index) => <li key={index}>{item.qty} × {item.name}</li>)}</ul>
                {!history && order.payment_method === "online" && order.payment_status !== "validado" &&
                  <p className="text-sm text-muted-foreground">{t("onlineRestaurant.paymentPending")}</p>}
                {!history && order.payment_proof_ref && order.payment_status === "pendente" && <div className="space-y-2 rounded-md border p-3">
                  <ImagemPrivada bucket={BUCKET_PRIVADO.comprovativos} refFicheiro={order.payment_proof_ref}
                    alt={t("orderManagement.paymentProof")} className="max-h-56 w-full object-contain" />
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={serviceAction.isPending} onClick={() => serviceAction.mutate({ id: order.id, review: "validado" })}>{t("orderManagement.confirmPayment")}</Button>
                    <Button variant="outline" disabled={serviceAction.isPending} onClick={() => serviceAction.mutate({ id: order.id, review: "rejeitado" })}>{t("orderManagement.rejectPayment")}</Button>
                  </div>
                </div>}
                {!history && order.status === "aguardando_motorista" && <Button variant="outline" disabled={serviceAction.isPending}
                  onClick={() => serviceAction.mutate({ id: order.id })}>{t("orderManagement.reoffer")}</Button>}
                {next && <Button onClick={() => advance.mutate({ id: order.id, next })} disabled={advance.isPending}>
                  {t(`orderManagement.advanceTo.${next}`, { defaultValue: status(next) })}
                </Button>}
              </CardContent></Card></li>;
            })}</ul>}
          {(!history || date) && (page > 0 || orders.data?.length === PAGE_SIZE) &&
            <div className="flex gap-2">
              <Button variant="outline" disabled={page === 0} onClick={() => setPage((n) => n - 1)}>{t("onlineRestaurant.previous")}</Button>
              <Button variant="outline" disabled={orders.data?.length !== PAGE_SIZE} onClick={() => setPage((n) => n + 1)}>{t("onlineRestaurant.next")}</Button>
            </div>}
          {user.email && <PasswordChange key={user.id} userId={user.id} email={user.email} />}
        </>}
      <Link to="/esqueci-senha" className="text-sm text-primary underline">{t("onlineRestaurant.forgot")}</Link>
    </main>
  </div>;
}
