import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, QrCode } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useInstallApp } from "@/hooks/useInstallApp";
import { supabase } from "@/integrations/supabase/client";
import { isStandalone } from "@/lib/push";
import { clearPendingTableOrder, savePendingTableOrder, tableOrderPath } from "@/lib/tableOrderLink";

function TableAccessCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-soft" aria-labelledby="table-access-title">
        <h1 id="table-access-title" className="flex items-center gap-2 text-xl font-semibold">
          <QrCode className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          {title}
        </h1>
        {children}
      </section>
    </main>
  );
}

function InstallForTableOrder({ path }: { path: string }) {
  const { t } = useTranslation();
  const { podeInstalar, instalar, ios } = useInstallApp();
  const [installState, setInstallState] = useState<"idle" | "prompting" | "accepted">("idle");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const url = new URL(path, window.location.origin).href;

  useEffect(() => savePendingTableOrder(path), [path]);

  async function install() {
    savePendingTableOrder(path);
    setInstallState("prompting");
    setInstallState(await instalar() === "accepted" ? "accepted" : "idle");
  }

  async function copyLink() {
    savePendingTableOrder(path);
    try {
      await navigator.clipboard.writeText(url);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return (
    <TableAccessCard title={t("tableOrder.installTitle")}>
      <p className="text-sm text-muted-foreground">{t("tableOrder.installRequired")}</p>
      {podeInstalar && installState === "idle" && (
        <Button onClick={() => void install()} className="w-full gap-2">
          <Download className="h-4 w-4" aria-hidden="true" />{t("installPrompt.install")}
        </Button>
      )}
      {installState === "prompting" && <p role="status" className="text-sm">{t("common.loading")}</p>}
      {!podeInstalar && installState === "idle" && (
        <p className="text-sm">{t(ios ? "tableOrder.installIOS" : "tableOrder.installBrowser")}</p>
      )}
      <p className="text-sm font-medium">{t("tableOrder.openInstalled")}</p>
      <div className="space-y-2 border-t pt-4">
        <p className="text-sm text-muted-foreground">{t("tableOrder.resumeInstructions")}</p>
        <Button variant="outline" onClick={() => void copyLink()}>{t("tableOrder.copyLink")}</Button>
        {copyState === "copied" && <p role="status" className="text-sm">{t("tableOrder.copied")}</p>}
        {copyState === "manual" && (
          <Input aria-label={t("tableOrder.linkLabel")} readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
        )}
      </div>
    </TableAccessCard>
  );
}

function ConfirmTableNumber({ businessId, token, path, children }: {
  businessId: string; token: string; path: string; children: (tableNumber: number) => ReactNode;
}) {
  const { t } = useTranslation();
  const [number, setNumber] = useState("");
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const table = useQuery({
    queryKey: ["restaurant-qr-table", businessId, token],
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_qr_table", {
        p_business_id: businessId, p_qr_token: token,
      });
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => clearPendingTableOrder(path), [path]);

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!table.data) return;
    if (!/^\d+$/.test(number.trim()) || Number(number) !== table.data) {
      setMismatch(true);
      return;
    }
    setConfirmed(table.data);
  }

  if (confirmed !== null && confirmed === table.data) return children(confirmed);

  return (
    <TableAccessCard title={t("tableOrder.title")}>
      {table.isPending ? <p role="status" className="text-sm">{t("common.loading")}</p>
        : table.isError ? (
          <Button variant="outline" onClick={() => void table.refetch()}>{t("common.tryAgain")}</Button>
        ) : !table.data ? <p role="alert" className="text-sm">{t("restaurantTables.qrInvalid")}</p>
          : (
            <form className="space-y-4" onSubmit={confirm}>
              <p className="text-sm text-muted-foreground">{t("tableOrder.numberHint")}</p>
              <div className="space-y-2">
                <Label htmlFor="qr-table-number">{t("tableOrder.numberLabel")}</Label>
                <Input id="qr-table-number" inputMode="numeric" autoComplete="off" maxLength={10} required
                  value={number} aria-invalid={mismatch}
                  aria-describedby={mismatch ? "qr-table-number-error" : undefined}
                  onChange={(event) => { setNumber(event.target.value); setMismatch(false); }} />
                {mismatch && <p id="qr-table-number-error" role="alert" className="text-sm text-destructive">
                  {t("tableOrder.numberMismatch")}
                </p>}
              </div>
              <Button type="submit" className="w-full">{t("tableOrder.openMenu")}</Button>
            </form>
          )}
    </TableAccessCard>
  );
}

export function RestaurantTableAccess({ businessId, token, children }: {
  businessId: string; token: string; children: (tableNumber: number) => ReactNode;
}) {
  const { t } = useTranslation();
  const [standalone, setStandalone] = useState(isStandalone);
  const path = tableOrderPath(businessId, token);

  useEffect(() => {
    const mode = window.matchMedia?.("(display-mode: standalone)");
    const update = () => setStandalone(isStandalone());
    mode?.addEventListener?.("change", update);
    return () => mode?.removeEventListener?.("change", update);
  }, []);

  if (!path) return <TableAccessCard title={t("tableOrder.title")}>
    <p role="alert" className="text-sm">{t("restaurantTables.qrInvalid")}</p>
  </TableAccessCard>;

  return standalone
    ? <ConfirmTableNumber businessId={businessId} token={token} path={path}>{children}</ConfirmTableNumber>
    : <InstallForTableOrder path={path} />;
}
