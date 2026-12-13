import { RestaurantStaffPinRecovery } from "@/components/RestaurantStaffPinRecovery";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PasswordInput } from "@/components/ui/password-input";
import { PhoneInput } from "@/components/PhoneInput";
import { isValidPhone, normalizePhone } from "@/lib/clientAuth";
import { isRestaurantStaffPin, RESTAURANT_STAFF_PIN_LENGTH, restaurantStaffPhone } from "@/lib/restaurantStaffAuth";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

const permissions = ["orders", "finance", "commission", "kitchen", "bar"] as const;

export function RestaurantTeam({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const queryKey = ["restaurant-team", businessId];
  const team = useQuery({
    queryKey,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_restaurant_team", { p_business_id: businessId });
      if (error) throw error;
      return data;
    },
  });
  const resetForm = () => {
    setEditingEmail(null);
    setName("");
    setPhone("");
    setPin("");
    setSelected([]);
  };
  const save = useMutation({
    mutationFn: async ({ email, access }: { email?: string; access: string[] }) => {
      if (!email) {
        const { error } = await supabase.functions.invoke("restaurant-create-staff", {
          body: { businessId, phone: normalizePhone(phone), pin, permissions: access, name: name.trim() },
        });
        if (error) {
          const response = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
          throw new Error(t(response?.error === "phone_taken" ? "restaurantTeam.phoneTaken" : "restaurantTeam.createError"));
        }
        return;
      }
      const { error } = await supabase.rpc("update_restaurant_team_member", {
        p_business_id: businessId, p_email: email.trim(), p_permissions: access, p_name: access.length ? name.trim() : "",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
      setFormOpen(false);
      resetForm();
      toast.success(t("restaurantTeam.saved"));
    },
    onError: (error) => toast.error(error.message || t("common.error")),
  });

  return (
    <Card className="max-w-3xl"><CardContent className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{t("restaurantTeam.title")}</h2>
        <Button type="button" onClick={() => { resetForm(); setFormOpen(true); }}>{t("restaurantTeam.create")}</Button>
      </div>
      <Link className="text-sm underline" to="/login?mode=equipa">{t("restaurantTeam.login")}</Link>
      <Dialog open={formOpen} onOpenChange={(open) => {
        if (save.isPending) return;
        setFormOpen(open);
        if (!open) resetForm();
      }}>
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t(editingEmail ? "restaurantTeam.edit" : "restaurantTeam.create")}</DialogTitle>
            <DialogDescription>{t("restaurantTeam.hint")}</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || !selected.length || save.isPending) return;
            if (!editingEmail && (!isValidPhone(phone) || !isRestaurantStaffPin(pin))) return;
            save.mutate({ email: editingEmail ?? undefined, access: selected });
          }}>
            <label className="block space-y-1 text-sm">
              <span>{t("restaurantPos.employeeName")}</span>
              <Input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            {editingEmail ? (
              <p className="break-words text-sm">{restaurantStaffPhone(editingEmail) ?? editingEmail}</p>
            ) : (
              <>
                <PhoneInput required value={phone} onChange={(event) => setPhone(event.target.value)} aria-label={t("auth.phone")} placeholder={t("auth.phonePlaceholder")} />
                <PasswordInput required inputMode="numeric" autoComplete="new-password" maxLength={RESTAURANT_STAFF_PIN_LENGTH}
                  aria-label={t("restaurantTeam.pinSixDigits")} placeholder={t("restaurantTeam.pinSixDigits")}
                  value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, RESTAURANT_STAFF_PIN_LENGTH))} />
              </>
            )}
            <label className="block space-y-1 text-sm">
              <span>{t("restaurantPos.role")}</span>
              <select className="block h-10 w-full rounded-md border bg-background px-2"
                value={selected.length === 1 && selected.includes("orders") ? "cashier" :
                  selected.length === 2 && selected.includes("orders") && selected.includes("finance") ? "manager" : "custom"}
                onChange={(event) => setSelected(event.target.value === "cashier" ? ["orders"] :
                  event.target.value === "manager" ? ["orders", "finance"] : [])}>
                <option value="custom">{t("restaurantPos.custom")}</option>
                <option value="cashier">{t("cashier.tab")}</option>
                <option value="manager">{t("restaurantPos.manager")}</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-3">
              {permissions.map((permission) => (
                <label key={permission} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={selected.includes(permission)}
                    onChange={(event) => setSelected((current) => event.target.checked
                      ? [...current, permission] : current.filter((value) => value !== permission))} />
                  {t(permission === "kitchen" || permission === "bar" ? `restaurantPreparation.${permission}` : `restaurantTeam.${permission}`)}
                </label>
              ))}
            </div>
            <Button disabled={!name.trim() || !selected.length || save.isPending || (!editingEmail && (!isValidPhone(phone) || !isRestaurantStaffPin(pin)))}>
              {t(editingEmail ? "restaurantTeam.save" : "restaurantTeam.create")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      {team.isError && <Button variant="outline" onClick={() => void team.refetch()}>{t("common.tryAgain")}</Button>}
      {team.data?.map((member) => (
        <div key={member.user_id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="min-w-0 break-all">
            <p className="text-sm font-medium">{member.display_name || restaurantStaffPhone(member.email) || member.email}</p>
            {member.display_name && <p className="text-xs text-muted-foreground">{restaurantStaffPhone(member.email) ?? member.email}</p>}
            <p className="text-xs text-muted-foreground">{member.permissions.length ? member.permissions.map((permission) => t(permission === "kitchen" || permission === "bar" ? `restaurantPreparation.${permission}` : `restaurantTeam.${permission}`)).join(" · ") : t("restaurantTeam.inactive")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!!member.permissions.length && restaurantStaffPhone(member.email) && (
              <RestaurantStaffPinRecovery businessId={businessId} memberId={member.user_id}
                memberName={member.display_name || restaurantStaffPhone(member.email) || member.email} />
            )}
            <Button variant="outline" size="sm" onClick={() => {
              setEditingEmail(member.email);
              setName(member.display_name ?? "");
              setSelected(member.permissions);
              setFormOpen(true);
            }}>{t("restaurantTeam.edit")}</Button>
            {!!member.permissions.length && <Button variant="ghost" size="sm" disabled={save.isPending}
              onClick={() => save.mutate({ email: member.email, access: [] })}>{t("restaurantTeam.remove")}</Button>}
          </div>
        </div>
      ))}
    </CardContent></Card>
  );
}
