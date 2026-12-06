import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { LoadError } from "@/components/LoadError";
import { supabase } from "@/integrations/supabase/client";

const endpoint = "https://www.itudoo.com/api/partner-orders";
const selectClass = "block h-10 w-full rounded-md border bg-background px-2 text-sm";

export function AdminOrderIntegrations({ userId, restaurants }: {
  userId: string; restaurants: { id: string; name: string }[];
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const key = ["admin-order-integrations", userId];
  const [businessId, setBusinessId] = useState("");
  const [label, setLabel] = useState("");
  const [allowUpdates, setAllowUpdates] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ id: string; action: "rotate" | "suspend" } | null>(null);
  const connections = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_list_order_integrations");
      if (error) throw error;
      return data;
    },
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: key }); };
  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("admin_create_order_integration", {
        p_business_id: businessId, p_label: label.trim(), p_can_update_orders: allowUpdates,
      });
      if (error) throw error;
      setSecret(data);
    },
    onSuccess: () => { setLabel(""); setAllowUpdates(false); refresh(); },
    onError: () => toast.error(t("adminIntegrations.failed")),
  });
  const update = useMutation({
    mutationFn: async (args: { p_id: string; p_active?: boolean; p_can_update_orders?: boolean; p_rotate?: boolean }) => {
      const { data, error } = await supabase.rpc("admin_update_order_integration", args);
      if (error) throw error;
      if (data) setSecret(data);
    },
    onSuccess: () => { setConfirmation(null); refresh(); },
    onError: () => toast.error(t("adminIntegrations.failed")),
  });
  const busy = create.isPending || update.isPending;
  const permissions = (updates: boolean) => t(updates ? "adminIntegrations.readWrite" : "adminIntegrations.readOnly");
  return <section className="space-y-4">
    <h1 className="text-2xl font-bold">{t("adminIntegrations.title")}</h1>
    <form className="grid items-end gap-3 rounded-xl border bg-card p-4 md:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]"
      onSubmit={(event) => {
        event.preventDefault();
        if (businessId && label.trim() && !busy) create.mutate();
      }}>
      <label className="space-y-1 text-sm">{t("admin.shop")}
        <select required className={selectClass} value={businessId} onChange={(event) => setBusinessId(event.target.value)}>
          <option value="">{t("adminIntegrations.chooseRestaurant")}</option>
          {restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">{t("adminIntegrations.partner")}
        <Input required maxLength={100} value={label} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <label className="space-y-1 text-sm">{t("adminIntegrations.permissions")}
        <select className={selectClass} value={String(allowUpdates)} onChange={(event) => setAllowUpdates(event.target.value === "true")}>
          <option value="false">{permissions(false)}</option><option value="true">{permissions(true)}</option>
        </select>
      </label>
      <Button type="submit" disabled={busy || !businessId || !label.trim()}>{t("adminIntegrations.create")}</Button>
    </form>
    {connections.isPending && <p role="status">{t("admin.loading")}</p>}
    {connections.isError && <LoadError onRetry={() => void connections.refetch()} />}
    {connections.isSuccess && connections.data.length === 0 && <p className="text-sm text-muted-foreground">{t("adminIntegrations.empty")}</p>}
    {connections.data?.map((row) => <article key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
      <div className="min-w-0">
        <h2 className="break-words font-semibold">{row.label ?? t("adminIntegrations.existing")} · {row.business_name}</h2>
        <p className="text-sm text-muted-foreground">
          {t(row.active ? "adminIntegrations.active" : "adminIntegrations.suspended")} · {new Date(row.start_at).toLocaleDateString(i18n.language === "kri" ? "pt" : i18n.language)}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-xs">{t("adminIntegrations.permissions")}
          <select className={selectClass} disabled={busy} value={String(row.can_update_orders)}
            onChange={(event) => update.mutate({ p_id: row.id, p_can_update_orders: event.target.value === "true" })}>
            <option value="false">{permissions(false)}</option><option value="true">{permissions(true)}</option>
          </select>
        </label>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmation({ id: row.id, action: "rotate" })}>
          {t("adminIntegrations.rotate")}
        </Button>
        <Button type="button" variant="outline" disabled={busy}
          onClick={() => row.active ? setConfirmation({ id: row.id, action: "suspend" }) : update.mutate({ p_id: row.id, p_active: true })}>
          {t(row.active ? "adminIntegrations.suspend" : "adminIntegrations.resume")}
        </Button>
      </div>
    </article>)}
    <ConfirmDialog open={!!confirmation} onOpenChange={(open) => { if (!open) setConfirmation(null); }}
      title={t(confirmation?.action === "rotate" ? "adminIntegrations.rotate" : "adminIntegrations.suspend")}
      description={t(confirmation?.action === "rotate" ? "adminIntegrations.rotateHint" : "adminIntegrations.suspendHint")}
      busy={update.isPending} destructive onConfirm={() => {
        if (!confirmation) return;
        update.mutate(confirmation.action === "rotate" ? { p_id: confirmation.id, p_rotate: true } : { p_id: confirmation.id, p_active: false });
      }} />
    <Dialog open={!!secret && !confirmation} onOpenChange={(open) => { if (!open) setSecret(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("adminIntegrations.key")}</DialogTitle>
          <DialogDescription>{t("adminIntegrations.keyHint")}</DialogDescription>
        </DialogHeader>
        <Input aria-label={t("adminIntegrations.key")} readOnly value={secret ?? ""} onFocus={(event) => event.target.select()} />
        <a className="break-all text-sm underline" href={endpoint}>{endpoint}</a>
        <Button type="button" onClick={async () => {
          if (!secret) return;
          try {
            await navigator.clipboard.writeText(secret);
            toast.success(t("adminIntegrations.copied"));
          } catch {
            toast.error(t("adminIntegrations.copyFailed"));
          }
        }}>{t("adminIntegrations.copy")}</Button>
      </DialogContent>
    </Dialog>
  </section>;
}
