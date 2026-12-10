import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type EditableMenuItem = Pick<Database["public"]["Tables"]["menu_items"]["Row"], "id" | "name" | "price" | "photo_url">;

type Props = {
  businessId: string;
  item: EditableMenuItem;
  uploadPhoto: (file: File) => Promise<string>;
  onClose: () => void;
  onCloseAutoFocus: () => void;
  onSaved: (item: EditableMenuItem) => void;
};

export function EditMenuItemDialog({ businessId, item, uploadPhoto, onClose, onCloseAutoFocus, onSaved }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(String(item.price));
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const uploadedPhoto = useRef<{ file: File; url: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError(t("businessEdit.imageTooLarge"));
      return;
    }
    if (file.type && !file.type.startsWith("image/")) {
      setError(t("businessEdit.invalidItemPhoto"));
      return;
    }
    setError("");
    setPhoto(file);
  }

  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const nextName = name.trim();
    const nextPrice = Number(price);
    if (!nextName) return setError(t("businessEdit.enterDishName"));
    if (!price.trim() || !Number.isFinite(nextPrice) || nextPrice < 0 || nextPrice > 9999999999.99) {
      return setError(t("businessEdit.enterValidPrice"));
    }

    const changes: Partial<Omit<EditableMenuItem, "id">> = {};
    if (nextName !== item.name.trim()) changes.name = nextName;
    if (nextPrice !== item.price) changes.price = nextPrice;
    if (!photo && Object.keys(changes).length === 0) return onClose();

    setError("");
    setSaving(true);
    try {
      if (photo) {
        try {
          if (uploadedPhoto.current?.file !== photo) {
            uploadedPhoto.current = { file: photo, url: await uploadPhoto(photo) };
          }
          changes.photo_url = uploadedPhoto.current.url;
        } catch {
          setError(t("businessEdit.itemPhotoError"));
          return;
        }
      }

      const { data, error: updateError } = await supabase.from("menu_items").update(changes)
        .eq("id", item.id).eq("business_id", businessId).select("id, name, price, photo_url").single();
      if (updateError || !data) throw updateError;
      onSaved(data);
      toast.success(t("businessEdit.itemUpdated"));
      onClose();
    } catch {
      setError(t("businessEdit.itemUpdateError"));
    } finally {
      setSaving(false);
    }
  }

  const photoUrl = preview ?? item.photo_url;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1rem)] overflow-y-auto rounded-lg"
        onCloseAutoFocus={(event) => { event.preventDefault(); onCloseAutoFocus(); }}>
        <DialogHeader>
          <DialogTitle>{t("restaurantProducts.edit")}</DialogTitle>
          <DialogDescription className="break-words">{item.name}</DialogDescription>
        </DialogHeader>
        <form onSubmit={saveItem} aria-busy={saving}>
          <fieldset disabled={saving} className="grid min-w-0 gap-4">
            <div className="space-y-1">
              <Label htmlFor="edit-menu-item-name">{t("businessEdit.dishNameRequired")}</Label>
              <Input id="edit-menu-item-name" value={name} onChange={(event) => setName(event.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="edit-menu-item-price">{t("businessEdit.priceRequired")}</Label>
              <Input id="edit-menu-item-price" type="number" inputMode="decimal" min="0" max="9999999999.99" step="0.01"
                value={price} onChange={(event) => setPrice(event.target.value)} required />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {photoUrl && <img src={photoUrl} alt="" className="h-14 w-14 shrink-0 rounded-lg border object-cover" />}
              <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={choosePhoto} />
              <Button type="button" variant="outline" className="gap-2" onClick={() => fileInput.current?.click()}>
                <Upload className="h-4 w-4" />
                {t(photoUrl ? "businessEdit.replaceItemPhoto" : "businessEdit.photoOptional")}
              </Button>
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
              <Button type="submit">{t(saving ? "businessEdit.saving" : "businessEdit.saveChanges")}</Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
