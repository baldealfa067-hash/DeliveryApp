import { PasswordInput } from "@/components/ui/password-input";
import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhoneInput } from "@/components/PhoneInput";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { isValidPhone, normalizePhone } from "@/lib/clientAuth";

type PartnerRole = "business" | "fleet" | "driver";
type ProvisionResult = { ok?: boolean; invited?: boolean };

export const AdminPartnerOnboarding = ({ onSaved }: { onSaved: () => void }) => {
  const { t } = useTranslation();
  const [role, setRole] = useState<PartnerRole>("business");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const needsPassword = role !== "business";
  const ready = !!name.trim() && isValidPhone(phone) && !!email.trim()
    && (!needsPassword || (password.trim().length >= 8 && new TextEncoder().encode(password).length <= 72));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !ready) return;
    setSubmitting(true);
    try {
      const number = normalizePhone(phone);
      const { data, error } = await supabase.functions.invoke<ProvisionResult>("admin-provision-partner", {
        body: { role, name: name.trim(), phone: number, email: email.trim(),
          ...(needsPassword ? { password } : {}) },
      });
      if (error) {
        const response = "context" in error ? error.context : undefined;
        const payload = response instanceof Response ? await response.json().catch(() => null) : null;
        toast.error(payload?.error || t("admin.partnerCreateError"));
        return;
      }
      if (!data?.ok) throw new Error("Missing confirmation");
      toast.success(t(data.invited ? "admin.partnerInviteSent" : "admin.partnerEmailActivated"));
      setName("");
      setPhone("");
      setEmail("");
      setPassword("");
      onSaved();
    } catch {
      toast.error(t("admin.partnerCreateError"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="max-w-xl">
      <CardContent className="p-4 sm:p-6">
        <form onSubmit={submit}>
          <fieldset disabled={submitting} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="partner-role">{t("admin.partnerType")}</Label>
              <Select value={role} onValueChange={(value) => { setRole(value as PartnerRole); setPassword(""); }} disabled={submitting}>
                <SelectTrigger id="partner-role"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="business">{t("admin.restaurants")}</SelectItem>
                  <SelectItem value="fleet">{t("admin.notifFleets")}</SelectItem>
                  <SelectItem value="driver">{t("auth.independentDriver")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="partner-name">{t("common.name")}</Label>
              <Input id="partner-name" value={name} required maxLength={100} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="partner-phone">{t("common.phone")}</Label>
              <PhoneInput id="partner-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="partner-email">{t("auth.email")}</Label>
              <Input id="partner-email" type="email" required maxLength={254} value={email}
                onChange={(e) => setEmail(e.target.value)} />
              {!needsPassword && <p className="text-sm text-muted-foreground">{t("admin.partnerEmailHint")}</p>}
            </div>
            {needsPassword && (
              <div className="space-y-1">
                <Label htmlFor="partner-password">{t("auth.password")}</Label>
                <PasswordInput id="partner-password" autoComplete="new-password" required
                  minLength={8} maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} />
                <Link to="/login?mode=email" target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">
                  {t("auth.loginTab")} · {t("auth.email")}
                </Link>
              </div>
            )}
            <Button type="submit" className="min-h-11" disabled={submitting || !ready}>
              {submitting ? t("common.saving") : t("admin.addPartner")}
            </Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
  );
};
