import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download, Loader2, Share } from "lucide-react";
import { isIOS, isStandalone } from "@/lib/push";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { useInstallApp } from "@/hooks/useInstallApp";

const ASKED_KEY = "bornaal:install-asked";

const InstallPrompt = () => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { pathname, search } = useLocation();
  const tableVisit = pathname.startsWith("/loja/") && new URLSearchParams(search).has("mesa");
  const { podeInstalar, instalar } = useInstallApp();

  useEffect(() => {
    if (isStandalone() || tableVisit) return;
    if (localStorage.getItem(ASKED_KEY)) return;

    // Mostra apenas na primeira visita, com um pequeno atraso
    const t = setTimeout(() => {
      if (localStorage.getItem(ASKED_KEY)) return;
      // Chrome/Android: espera pelo evento; iOS: mostra instruções
      if (podeInstalar || isIOS()) setOpen(true);
    }, 2500);

    return () => clearTimeout(t);
  }, [podeInstalar, tableVisit]);

  const handleInstall = async () => {
    if (!podeInstalar) return;
    setBusy(true);
    try {
      const outcome = await instalar();
      if (outcome === "accepted") localStorage.setItem(ASKED_KEY, "1");
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  const handleLater = () => {
    localStorage.setItem(ASKED_KEY, "1");
    setOpen(false);
  };

  const { t } = useTranslation();
  const ios = isIOS();

  return (
    <Dialog open={open && !tableVisit} onOpenChange={(o) => { if (!o) handleLater(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 mb-1">
            {ios ? <Share className="h-6 w-6 text-primary" /> : <Download className="h-6 w-6 text-primary" />}
          </div>
          <DialogTitle className="text-center">
            {ios ? t("installPrompt.iosTitle") : t("installPrompt.androidTitle")}
          </DialogTitle>
          <DialogDescription className="text-center">
            {ios ? (
              <>
                {t("installPrompt.iosDesc1")}{" "}
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <Share className="h-3.5 w-3.5" /> {t("installPrompt.iosShare")}
                </span>{" "}
                {t("installPrompt.iosDesc2")}{" "}
                <span className="font-medium text-foreground">"{t("installPrompt.iosAdd")}"</span>. {t("installPrompt.iosDesc3")}
              </>
            ) : (
              t("installPrompt.androidDesc")
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col sm:flex-col gap-2">
          {!ios && (
            <Button onClick={handleInstall} disabled={!podeInstalar || busy} className="w-full">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("installPrompt.install")}
            </Button>
          )}
          <Button variant="outline" onClick={handleLater} className="w-full">
            {t("installPrompt.later")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default InstallPrompt;
