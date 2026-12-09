import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { QrCode } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TableOrderScanner } from "@/components/TableOrderScanner";
import { isStandalone } from "@/lib/push";
import { parseTableOrderLink, readPendingTableOrder } from "@/lib/tableOrderLink";

export function TableOrderResume({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"scan" | "paste">("scan");
  const [link, setLink] = useState("");
  const [invalid, setInvalid] = useState(false);

  if (!isStandalone()) return null;

  function handleOpen(next: boolean) {
    if (next) {
      const pending = readPendingTableOrder();
      if (pending) {
        navigate(pending);
        return;
      }
      setLink("");
      setInvalid(false);
      setMethod("scan");
    }
    setOpen(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const path = parseTableOrderLink(link.trim());
    if (!path) {
      setInvalid(true);
      return;
    }
    openTable(path);
  }

  function openTable(path: string) {
    setOpen(false);
    navigate(path);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size={compact ? "icon" : "default"}
          className={compact ? "h-11 w-11" : "h-12 w-full gap-2"}
          aria-label={t("tableOrder.scanTitle")} title={t("tableOrder.scanTitle")}>
          <QrCode className="h-5 w-5 text-primary" aria-hidden="true" />
          {!compact && t("tableOrder.scanTitle")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1rem)] max-w-sm overflow-y-auto rounded-lg">
        <DialogHeader>
          <DialogTitle>{t(method === "scan" ? "tableOrder.scanTitle" : "tableOrder.pasteLink")}</DialogTitle>
          <DialogDescription>{t(method === "scan" ? "tableOrder.scanHint" : "tableOrder.pasteInstructions")}</DialogDescription>
        </DialogHeader>
        {open && (method === "scan" ? (
          <TableOrderScanner onRead={openTable} />
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="table-order-link">{t("tableOrder.linkLabel")}</Label>
              <Input id="table-order-link" inputMode="url" autoComplete="off" required
                value={link} aria-invalid={invalid}
                onChange={(event) => { setLink(event.target.value); setInvalid(false); }} />
            </div>
            {invalid && <p role="alert" className="text-sm text-destructive">{t("restaurantTables.qrInvalid")}</p>}
            <DialogFooter><Button type="submit">{t("tableOrder.openLink")}</Button></DialogFooter>
          </form>
        ))}
        <Button type="button" variant="ghost" onClick={() => setMethod(method === "scan" ? "paste" : "scan")}>
          {t(method === "scan" ? "tableOrder.pasteLink" : "tableOrder.scanTitle")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
