import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

function freshSignIn(token: string): boolean {
  try {
    const raw = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { amr } = JSON.parse(atob(raw));
    const now = Math.floor(Date.now() / 1000);
    return Array.isArray(amr) && amr.some((item) => item?.method === "password" &&
      typeof item.timestamp === "number" && item.timestamp >= now - 300 && item.timestamp <= now + 30);
  } catch {
    return false;
  }
}

type SensitiveAction = { confirm: () => Promise<boolean>; close: () => void };

export function RestaurantStaffPinRecovery({ businessId, memberId, memberName, sensitiveAction }: {
  businessId: string; memberId?: string; memberName?: string; sensitiveAction?: SensitiveAction;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [enrolment, setEnrolment] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [pin, setPin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setOpen(true); setBusy(true); setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || !freshSignIn(session.access_token)) { setNeedsSignIn(true); return; }
      const { data, error: factorError } = await supabase.auth.mfa.listFactors();
      if (factorError) throw factorError;
      setFactorId(data.totp.find((factor) => factor.status === "verified")?.id ?? null);
    } catch { setError("staffPinRecovery.unavailable"); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (sensitiveAction) void start();
    // The parent mounts this dialog only when a change is awaiting confirmation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function enrol() {
    setBusy(true); setError(null);
    try {
      const { data, error: err } = await supabase.auth.mfa.enroll({
        factorType: "totp", friendlyName: "iTudoo",
      });
      if (err) throw err;
      setEnrolment({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      setFactorId(data.id);
    } catch { setError("staffPinRecovery.unavailable"); }
    finally { setBusy(false); }
  }

  async function recover(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !factorId || !/^\d{6}$/.test(code)) return;
    setBusy(true); setError(null);
    const currentCode = code;
    setCode("");
    try {
      const { data, error: mfaError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: currentCode });
      if (mfaError) { setError("staffPinRecovery.codeError"); return; }
      setEnrolment(null);
      if (sensitiveAction) {
        if (await sensitiveAction.confirm()) sensitiveAction.close();
        else setError("paymentChange.saveError");
        return;
      }
      const { data: result, error: resetError } = await supabase.functions.invoke("restaurant-reset-staff-pin", {
        headers: { Authorization: `Bearer ${data.access_token}` },
        body: { businessId, memberId },
      });
      if (resetError) {
        const reply = resetError.context instanceof Response ? await resetError.context.json().catch(() => null) : null;
        if (reply?.error === "sign_in_again") setNeedsSignIn(true);
        else setError("staffPinRecovery.unavailable");
        return;
      }
      if (!/^\d{6}$/.test(result?.pin ?? "")) throw new Error("Unexpected recovery response");
      setPin(result.pin);
    } catch { setError("staffPinRecovery.unavailable"); }
    finally { setBusy(false); }
  }

  function close() {
    if (busy) return;
    if (enrolment) void supabase.auth.mfa.unenroll({ factorId: enrolment.id });
    setOpen(false); setFactorId(null); setEnrolment(null); setCode(""); setPin(null);
    setNeedsSignIn(false); setError(null); sensitiveAction?.close();
  }

  async function signInAgain() {
    setBusy(true);
    try {
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
      navigate("/login", { replace: true });
    } catch { setError("staffPinRecovery.unavailable"); setBusy(false); }
  }

  return <>
    {!sensitiveAction && <Button type="button" variant="outline" size="sm" onClick={() => void start()}>{t("staffPinRecovery.title")}</Button>}
    <Dialog open={open} onOpenChange={(show) => { if (!show) close(); }}>
      <DialogContent className="max-h-[90dvh] max-w-sm overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t(sensitiveAction ? "paymentChange.title" : "staffPinRecovery.title")}</DialogTitle>
          <DialogDescription>{sensitiveAction ? t("paymentChange.description") : t("staffPinRecovery.member", { name: memberName })}</DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive" role="alert">{t(error)}</p>}
        {pin ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("staffPinRecovery.result")}</p>
            <p className="select-all rounded-md bg-muted p-3 text-center font-mono text-xl tracking-widest">{pin}</p>
            <Button type="button" onClick={close}>{t("common.close")}</Button>
          </div>
        ) : needsSignIn ? (
          <div className="space-y-3">
            <p className="text-sm">{t("staffPinRecovery.freshSignIn")}</p>
            <Button type="button" disabled={busy} onClick={() => void signInAgain()}>{t("staffPinRecovery.signInAgain")}</Button>
          </div>
        ) : factorId ? (
          <form className="space-y-3" onSubmit={(event) => void recover(event)}>
            {enrolment && <div className="space-y-2">
              <p className="text-sm">{t("staffPinRecovery.enrolHint")}</p>
              <img className="mx-auto h-36 w-36" src={enrolment.qr} alt={t("staffPinRecovery.qr")} />
              <p className="break-all text-center font-mono text-xs">{enrolment.secret}</p>
            </div>}
            <label className="block space-y-1 text-sm">
              <span>{t("staffPinRecovery.authenticatorCode")}</span>
              <Input value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
            </label>
            <Button type="submit" disabled={busy || code.length !== 6}>{t(sensitiveAction ? "paymentChange.confirm" : "staffPinRecovery.generate")}</Button>
          </form>
        ) : busy ? <p role="status" className="text-sm">{t("common.loading")}</p> :
          error ? <Button type="button" variant="outline" onClick={() => void start()}>{t("common.tryAgain")}</Button> :
          <Button type="button" onClick={() => void enrol()}>{t("staffPinRecovery.enrol")}</Button>}
      </DialogContent>
    </Dialog>
  </>;
}
