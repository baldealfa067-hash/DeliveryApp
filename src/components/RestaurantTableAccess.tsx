import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, QrCode, Smartphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useInstallApp } from "@/hooks/useInstallApp";
import { supabase } from "@/integrations/supabase/client";
import { isStandalone } from "@/lib/push";
import { androidTableOrderIntent, clearPendingTableOrder, savePendingTableOrder, tableOrderPath } from "@/lib/tableOrderLink";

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
  const [openAttempted, setOpenAttempted] = useState(() => new URLSearchParams(window.location.search).get("abrir") === "app");
  const url = new URL(path, window.location.origin).href;
  const openApp = /android/i.test(navigator.userAgent) ? androidTableOrderIntent(path) : null;
  const canInstall = podeInstalar && installState === "idle";

  useEffect(() => {
    savePendingTableOrder(path);
    const accepted = () => setInstallState("accepted");
    window.addEventListener("appinstalled", accepted);
    return () => window.removeEventListener("appinstalled", accepted);
  }, [path]);

  async function install() {
    savePendingTableOrder(path);
    setInstallState("prompting");
    const outcome = await instalar();
    setInstallState((state) => state === "accepted" || outcome === "accepted" ? "accepted" : "idle");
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
    <TableAccessCard title={t(installState === "accepted" || openAttempted ? "tableOrder.openTitle" : "tableOrder.installTitle")}>
      {installState !== "accepted" && !openAttempted && (
        <p className="text-sm text-muted-foreground">{t("tableOrder.installRequired")}</p>
      )}
      {canInstall && (
        <Button onClick={() => void install()} className="w-full gap-2">
          <Download className="h-4 w-4" aria-hidden="true" />{t("installPrompt.install")}
        </Button>
      )}
      {installState === "prompting" && <p role="status" className="text-sm">{t("common.loading")}</p>}
      {!podeInstalar && installState === "idle" && (
        <p className="text-sm">{t(ios ? "tableOrder.installIOS" : "tableOrder.installBrowser")}</p>
      )}
      {openApp && installState !== "prompting" && (
        <Button asChild variant={canInstall ? "outline" : "default"} className="w-full gap-2">
          <a href={openApp} onClick={() => { savePendingTableOrder(path); setOpenAttempted(true); }}>
            <Smartphone className="h-4 w-4" aria-hidden="true" />{t("tableOrder.openApp")}
          </a>
        </Button>
      )}
      {(!openApp || openAttempted) && (
        <p className="text-sm font-medium" role={openAttempted ? "status" : undefined}>
          {t(openAttempted ? "tableOrder.openAppFallback" : "tableOrder.openInstalled")}
        </p>
      )}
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

function LoadTableMenu({ businessId, token, path, children }: {
  businessId: string; token: string; path: string; children: (tableNumber: number) => ReactNode;
}) {
  const { t } = useTranslation();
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

  if (table.data) return children(table.data);

  return (
    <TableAccessCard title={t("tableOrder.title")}>
      {table.isPending ? <p role="status" className="text-sm">{t("common.loading")}</p>
        : table.isError ? (
          <Button variant="outline" onClick={() => void table.refetch()}>{t("common.tryAgain")}</Button>
        ) : <p role="alert" className="text-sm">{t("restaurantTables.qrInvalid")}</p>}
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
    ? <LoadTableMenu businessId={businessId} token={token} path={path}>{children}</LoadTableMenu>
    : <InstallForTableOrder path={path} />;
}
