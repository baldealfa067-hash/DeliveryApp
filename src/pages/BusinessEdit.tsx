import { RestaurantStaffPinRecovery } from "@/components/RestaurantStaffPinRecovery";
import { RestaurantOrderSoundSettings } from "@/components/RestaurantOrderSoundSettings";
import { RestaurantCashierSettings } from "@/components/RestaurantCashierSettings";
import { EditMenuItemDialog } from "@/components/EditMenuItemDialog";
import { MenuPromotionDialog } from "@/components/MenuPromotionDialog";
import { getMenuPrice, isPromotionActive, type PromotionFields } from "@/lib/menuPromotions";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  LogOut,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Upload,
  Loader2,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  FileCheck2,
  Store,
  UtensilsCrossed,
  Plus,
  Pencil,
  MapPin,
  Minus,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BusinessHoursEditor } from "@/components/BusinessHoursEditor";
import { BusinessGallery } from "@/components/BusinessGallery";
import { BusinessLocationVoice } from "@/components/BusinessLocationVoice";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { PUBLIC_PROFILE_COLUMNS } from "@/lib/profileColumns";
import { useAuth } from "@/hooks/useAuth";
import { useBusinessCategories } from "@/hooks/useProviders";
import { useBairros } from "@/hooks/useBairros";
import { toast } from "sonner";
import { LOCATION_OPTIONS } from "@/lib/locations";
import { canSubmitVerification, verificationDescription } from "@/lib/verification";
import ManageList from "@/components/ManageList";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { formatCFA } from "@/lib/format";
import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { getCategoryName } from "@/lib/categoryI18n";
// LocationPicker hidden by product decision — voice directions replace map in Bissau context
// import { LocationPicker } from "@/components/LocationPicker";
import type { GeoPosition } from "@/hooks/useGeolocation";

type ConsumptionOption = "comer_no_local" | "para_levar" | "entrega";

const CONSUMPTION_OPTIONS: { value: ConsumptionOption; labelKey: string; descKey: string }[] = [
  { value: "comer_no_local", labelKey: "businessEdit.eatIn", descKey: "businessEdit.eatInDesc" },
  { value: "para_levar", labelKey: "businessEdit.takeAway", descKey: "businessEdit.takeAwayDesc" },
  { value: "entrega", labelKey: "businessEdit.delivery", descKey: "businessEdit.deliveryDesc" },
];

type OrangeMoneyMethod = "" | "codigo" | "numero";

type Form = {
  name: string;
  category: string;
  phone: string;
  merchant_code: string;
  payment_number: string;
  /** "" = não recebe por Orange Money. */
  orange_money_method: OrangeMoneyMethod;
  location: string;
  description: string;
  photo_url: string;
  prep_time_minutes: string;
  consumption_options: ConsumptionOption[];
};

const empty: Form = {
  name: "",
  category: "",
  phone: "",
  merchant_code: "",
  payment_number: "",
  orange_money_method: "",
  location: "",
  description: "",
  photo_url: "",
  prep_time_minutes: "",
  consumption_options: [],
};

type MenuCategory = { id: string; name: string };
type MenuItem = PromotionFields & { id: string; name: string; price: number; photo_url: string | null; category_id: string | null; track_stock: boolean; stock_qty: number | null; is_orderable: boolean };


/**
 * As colunas privadas de `profiles` (merchant_code, payment_number e as de
 * verificação) deixaram de ser legíveis directamente por `authenticated` --
 * qualquer conta lia as de toda a gente. Vêm agora por RPC, que resolve o dono
 * pelo auth.uid() de quem chama e não aceita id nenhum de fora.
 */
type PerfilPrivado = {
  merchant_code: string | null;
  payment_number: string | null;
  orange_money_method: string | null;
  verification_doc_url: string | null;
  verification_selfie_url: string | null;
  verification_reason: string | null;
  location_voice_url: string | null;
};

const lerPrivadasDoMeuPerfil = async (): Promise<PerfilPrivado | null> => {
  const { data, error } = await (
    supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: unknown }>
  )("get_my_profile_private");
  if (error) return null;
  return ((data as PerfilPrivado[]) ?? [])[0] ?? null;
};

const BusinessDashboard = ({ menuOnly = false }: { menuOnly?: boolean }) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const selectedSection = params.get("section");
  const standaloneMenu = menuOnly || selectedSection === "menu";
  const section = standaloneMenu ? "menu" : selectedSection === "menu" || selectedSection === "verification" || selectedSection === "visibility" || selectedSection === "payments" || selectedSection === "cashier-opening" || selectedSection === "order-sound"
    ? selectedSection : "profile";
  const { user, isBusiness, isAdmin, rolesLoaded, loading, signOut } = useAuth();
  const [profileId, setProfileId] = useState<string | null>(null);
  const [savingStock, setSavingStock] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(empty);
  const [initialPayment, setInitialPayment] = useState<Pick<Form, "merchant_code" | "payment_number" | "orange_money_method"> | null>(null);
  const [paymentLoadFailed, setPaymentLoadFailed] = useState(false);
  const [pendingPaymentSave, setPendingPaymentSave] = useState<(() => Promise<boolean>) | null>(null);

  const [businessLocation, setBusinessLocation] = useState<GeoPosition | null>(null);
  const pickupSection = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (profileId && window.location.hash === "#ponto-de-recolha") {
      pickupSection.current?.scrollIntoView({ block: "center" });
    }
  }, [profileId, section]);

  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { data: categories = [] } = useBusinessCategories();
  const { data: bairros = [] } = useBairros();
  const locationOptions = bairros.length ? bairros : LOCATION_OPTIONS;
  const [verificationStatus, setVerificationStatus] = useState<string>("none");
  const [verificationReason, setVerificationReason] = useState<string | null>(null);
  const [verifyDoc, setVerifyDoc] = useState<File | null>(null);
  const [verifySelfie, setVerifySelfie] = useState<File | null>(null);
  const [verifying, setVerifying] = useState(false);
  const verifyDocRef = useRef<HTMLInputElement>(null);
  const verifySelfieRef = useRef<HTMLInputElement>(null);

  const [menuCategories, setMenuCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categoryOrder, setCategoryOrder] = useState<MenuCategory[] | null>(null);
  const [savingCategoryOrder, setSavingCategoryOrder] = useState(false);
  const [categoryToDelete, setCategoryToDelete] = useState<MenuCategory | null>(null);
  const [itemToDelete, setItemToDelete] = useState<MenuItem | null>(null);
  const [itemToEdit, setItemToEdit] = useState<MenuItem | null>(null);
  const [promotionItem, setPromotionItem] = useState<MenuItem | null>(null);
  const editItemButton = useRef<HTMLButtonElement | null>(null);

  const [itemForm, setItemForm] = useState({ name: "", price: "", category_id: "", photo_url: "" });
  const [itemUploading, setItemUploading] = useState(false);
  const itemFileRef = useRef<HTMLInputElement>(null);

  const loadMenu = async (pid: string) => {
    const [{ data: cats }, { data: items }] = await Promise.all([
      supabase.from("menu_categories").select("id, name").eq("business_id", pid).order("display_position", { nullsFirst: false }).order("name").order("id"),
      supabase.from("menu_items").select("id, name, price, photo_url, category_id, track_stock, stock_qty, is_orderable, promotion_enabled, promotion_percent, promotion_starts_at, promotion_ends_at").eq("business_id", pid).order("name"),
    ]);
    setMenuCategories((cats ?? []) as MenuCategory[]);
    setMenuItems((items ?? []) as MenuItem[]);
  };

  const profileOwnerId = user?.id;
  useEffect(() => {
    if (loading || !rolesLoaded) return;
    if (!profileOwnerId) return navigate("/login", { replace: true });
    if (!isBusiness && !isAdmin) return navigate("/inicio", { replace: true });
    let cancelled = false;
    setFetching(true);
    setProfileId(null);
    setForm(empty);
    setBusinessLocation(null);
    setInitialPayment(null);
    setPaymentLoadFailed(false);
    (async () => {
      const { data, error: profileError } = await supabase.from("profiles").select(PUBLIC_PROFILE_COLUMNS).eq("user_id", profileOwnerId).maybeSingle();
      if (cancelled) return;
      if (profileError) {
        setPaymentLoadFailed(true);
        setFetching(false);
        return;
      }
      if (data) {
        setProfileId(data.id);
        setVerificationStatus(data.verification_status ?? "none");
        // Privadas por RPC; chegam a seguir e preenchem o formulário.
        void lerPrivadasDoMeuPerfil().then((priv) => {
          if (cancelled) return;
          if (!priv) { setPaymentLoadFailed(true); return; }
          const payment = {
            merchant_code: priv.merchant_code ?? "", payment_number: priv.payment_number ?? "",
            orange_money_method: (priv.orange_money_method === "codigo" || priv.orange_money_method === "numero")
              ? priv.orange_money_method as OrangeMoneyMethod : "" as OrangeMoneyMethod,
          };
          setVerificationReason(priv.verification_reason);
          setInitialPayment(payment);
          setForm((f) => ({ ...f, ...payment }));
        }).catch(() => { if (!cancelled) setPaymentLoadFailed(true); });
        setForm({
          name: data.name ?? "",
          category: data.category ?? "",
          phone: data.phone ?? "",
          merchant_code: "",
          payment_number: "",
          orange_money_method: "",
          location: data.location ?? "",
          description: data.description ?? "",
          photo_url: data.photo_url ?? "",
          prep_time_minutes: data.prep_time_minutes != null ? String(data.prep_time_minutes) : "",
          consumption_options: ((data.consumption_options ?? []) as ConsumptionOption[]).filter((o) =>
            ["comer_no_local", "para_levar", "entrega"].includes(o)
          ),
        });
        if (data.lat && data.lng) {
          setBusinessLocation({ lat: data.lat, lng: data.lng, accuracy: 0 });
        }
        loadMenu(data.id);
      }
      if (!cancelled) setFetching(false);
    })();
    return () => { cancelled = true; };
  }, [profileOwnerId, isBusiness, isAdmin, rolesLoaded, loading, navigate]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    if (file.size > 5 * 1024 * 1024) return toast.error(t("businessEdit.imageTooLarge"));
    setUploading(true);
    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const path = `${user.id}/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("avatars").upload(path, file, { upsert: true, contentType: file.type });
    if (error) { setUploading(false); return toast.error(error.message); }
    const { data } = supabase.storage.from("avatars").getPublicUrl(path);
    setForm((f) => ({ ...f, photo_url: data.publicUrl }));
    setUploading(false);
    toast.success(t("businessEdit.photoUploaded"));
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const uploadMenuItemPhoto = async (file: File) => {
    if (!user) throw new Error(t("businessEdit.itemUpdateError"));
    if (file.size > 5 * 1024 * 1024) throw new Error(t("businessEdit.imageTooLarge"));
    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const path = `${user.id}/menu/${crypto.randomUUID()}.${ext}`;
    const bucket = supabase.storage.from("portfolio");
    const { error } = await bucket.upload(path, file, { contentType: file.type });
    if (error) throw error;
    return bucket.getPublicUrl(path).data.publicUrl;
  };

  const handleItemPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    setItemUploading(true);
    try {
      const photo_url = await uploadMenuItemPhoto(file);
      setItemForm((f) => ({ ...f, photo_url }));
      toast.success(t("businessEdit.itemPhotoUploaded"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("businessEdit.itemPhotoError"));
    } finally {
      setItemUploading(false);
      if (itemFileRef.current) itemFileRef.current.value = "";
    }
  };

  const submitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profileId) return;
    if (!verifyDoc || !verifySelfie) return toast.error(t("businessEdit.needDocs"));
    if (verifyDoc.size > 5 * 1024 * 1024 || verifySelfie.size > 5 * 1024 * 1024) {
      return toast.error(t("businessEdit.filesTooLarge"));
    }
    setVerifying(true);
    const ext = (f: File) => f.name.split(".").pop()?.toLowerCase() || "jpg";
    const docPath = `${user.id}/doc-${Date.now()}.${ext(verifyDoc)}`;
    const selfiePath = `${user.id}/selfie-${Date.now()}.${ext(verifySelfie)}`;
    const { error: docErr } = await supabase.storage.from("verification").upload(docPath, verifyDoc, { contentType: verifyDoc.type });
    if (docErr) { setVerifying(false); return toast.error(docErr.message); }
    const { error: selfieErr } = await supabase.storage.from("verification").upload(selfiePath, verifySelfie, { contentType: verifySelfie.type });
    if (selfieErr) { setVerifying(false); return toast.error(selfieErr.message); }
    const { error } = await supabase.from("profiles").update({
      verification_status: "pendente",
      verification_doc_url: docPath,
      verification_selfie_url: selfiePath,
      verification_reason: null,
      verification_submitted_at: new Date().toISOString(),
    }).eq("id", profileId);
    setVerifying(false);
    if (error) return toast.error(error.message);
    setVerificationStatus("pendente");
    setVerificationReason(null);
    setVerifyDoc(null);
    setVerifySelfie(null);
    toast.success(t("businessEdit.verificationSubmitted"));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || saving || pendingPaymentSave) return;
    if (profileId && section === "payments" && !initialPayment) return toast.error(t("paymentChange.loadError"));
    if (!form.name || !form.category || !form.phone || !form.location) {
      if (profileId && section === "payments") setParams({});
      return toast.error(t("businessEdit.requiredFields"));
    }
    if (!form.consumption_options.length) {
      if (profileId && section === "payments") setParams({});
      return toast.error(t("businessEdit.needConsumption"));
    }
    const prepTime = form.prep_time_minutes.trim() ? Number(form.prep_time_minutes) : null;
    if (prepTime !== null && (!Number.isInteger(prepTime) || prepTime < 1 || prepTime > 480)) {
      if (profileId && section === "payments") setParams({});
      return toast.error(t("businessEdit.prepTimeInvalid"));
    }
    // A base recusa na mesma (CHECK profiles_orange_money_method_coerente); isto
    // só evita o erro técnico e diz ao dono o que falta.
    if (form.orange_money_method === "codigo" && !form.merchant_code.trim()) {
      if (profileId && section !== "payments") setParams({ section: "payments" });
      return toast.error(t("businessEdit.orangeMoneyNeedsCode"));
    }
    if (form.orange_money_method === "numero" && !form.payment_number.trim()) {
      if (profileId && section !== "payments") setParams({ section: "payments" });
      return toast.error(t("businessEdit.orangeMoneyNeedsNumber"));
    }
    const currentPayment = {
      merchant_code: form.merchant_code.trim(), payment_number: form.payment_number.trim(),
      orange_money_method: form.orange_money_method,
    };
    const paymentPayload = {
      merchant_code: currentPayment.merchant_code || null,
      payment_number: currentPayment.payment_number || null,
      orange_money_method: currentPayment.orange_money_method || null,
    };
    const hasPaymentChange = profileId ? Boolean(initialPayment && (
      currentPayment.merchant_code !== initialPayment.merchant_code.trim() ||
      currentPayment.payment_number !== initialPayment.payment_number.trim() ||
      currentPayment.orange_money_method !== initialPayment.orange_money_method
    )) : Object.values(paymentPayload).some(Boolean);
    const payload = {
      name: form.name.trim(),
      category: form.category.trim(),
      phone: form.phone.trim(),
      ...(hasPaymentChange ? paymentPayload : {}),
      location: form.location.trim(),
      description: form.description.trim() || null,
      photo_url: form.photo_url.trim() || null,
      prep_time_minutes: prepTime,
      consumption_options: form.consumption_options,
      profile_type: "business",
      price_type: "combinar",
      user_id: user.id,
    };
    const persist = async (): Promise<boolean> => {
      setSaving(true);
      try {
        const write = (body: typeof payload | Omit<typeof payload, "prep_time_minutes">) =>
          profileId
            ? supabase.from("profiles").update(body).eq("id", profileId).select(PUBLIC_PROFILE_COLUMNS).single()
            : supabase.from("profiles").insert(body).select(PUBLIC_PROFILE_COLUMNS).single();

        let { error, data } = await write(payload);
        // A coluna prep_time_minutes chegou na migração 20260906000011. Se o front
        // for para produção antes de a migração correr, o PostgREST devolve PGRST204
        // e o restaurante ficava sem conseguir guardar o perfil. Guardamos o resto e
        // avisamos. Este bloco pode desaparecer assim que a migração estiver aplicada.
        if (error?.code === "PGRST204" && error.message.includes("prep_time_minutes")) {
          const { prep_time_minutes: _omitted, ...withoutPrepTime } = payload;
          ({ error, data } = await write(withoutPrepTime));
          if (!error) toast.warning(t("businessEdit.prepTimeUnavailable"));
        }
        if (error) {
          toast.error(error.message === "orange_money_confirmation_required" ? t("paymentChange.saveError") : error.message);
          return false;
        }
        if (hasPaymentChange) setInitialPayment(currentPayment);
        if (data) {
          setProfileId(data.id);
          await supabase.rpc("register_as_business");
        }
        if (businessLocation) {
          const { error: locationError } = await supabase.rpc("update_business_location", {
            p_lat: businessLocation.lat, p_lng: businessLocation.lng,
          });
          if (locationError) {
            toast.error(t("businessEdit.pickupSaveError"));
            return true;
          }
        }
        toast.success(t("businessEdit.profileSaved"));
        return true;
      } catch {
        toast.error(t("common.error"));
        return false;
      } finally {
        setSaving(false);
      }
    };
    if (hasPaymentChange) {
      setPendingPaymentSave(() => persist);
      return;
    }
    await persist();
  };

  const moveMenuCategory = (from: number, to: number) => {
    setCategoryOrder((previous) => {
      if (!previous || to < 0 || to >= previous.length) return previous;
      const reordered = [...previous];
      const [category] = reordered.splice(from, 1);
      reordered.splice(to, 0, category);
      return reordered;
    });
  };

  const saveMenuCategoryOrder = async () => {
    if (!profileId || !categoryOrder || savingCategoryOrder) return;
    setSavingCategoryOrder(true);
    try {
      const { error } = await supabase.rpc("save_restaurant_menu_order", {
        p_business_id: profileId,
        p_category_ids: categoryOrder.map(({ id }) => id),
      });
      if (error) {
        if (error.code === "22023") {
          setCategoryOrder(null);
          await loadMenu(profileId);
        }
        toast.error(t("restaurantSetup.orderError"));
        return;
      }
      setMenuCategories(categoryOrder);
      setCategoryOrder(null);
      toast.success(t("restaurantSetup.orderSaved"));
    } finally {
      setSavingCategoryOrder(false);
    }
  };

  const addMenuCategory = async (name: string) => {
    if (!profileId) return;
    const { error } = await supabase.from("menu_categories").insert({ business_id: profileId, name });
    if (error) return toast.error(error.message);
    toast.success(t("businessEdit.categoryAdded"));
    loadMenu(profileId);
  };

  const renameMenuCategory = async (id: string, name: string) => {
    if (!profileId) return;
    const { error } = await supabase.from("menu_categories").update({ name }).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success(t("businessEdit.categoryUpdated"));
    loadMenu(profileId);
  };

  const removeMenuCategory = async (id: string) => {
    if (!profileId) return;
    const { error } = await supabase.from("menu_categories").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success(t("businessEdit.categoryDeleted"));
    loadMenu(profileId);
  };

  const addMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileId) return;
    if (!itemForm.name.trim()) return toast.error(t("businessEdit.enterDishName"));
    const price = parseFloat(itemForm.price);
    if (isNaN(price) || price < 0) return toast.error(t("businessEdit.enterValidPrice"));
    const { error } = await supabase.from("menu_items").insert({
      business_id: profileId,
      category_id: itemForm.category_id || null,
      name: itemForm.name.trim(),
      price,
      photo_url: itemForm.photo_url || null,
    });
    if (error) return toast.error(error.message);
    toast.success(t("businessEdit.itemAdded"));
    setItemForm({ name: "", price: "", category_id: "", photo_url: "" });
    loadMenu(profileId);
  };

  /**
   * O stock muda SEMPRE pela RPC. A coluna `stock_qty` tem o UPDATE revogado ao
   * `authenticated` de propósito: se o painel pudesse escrevê-la directamente,
   * o registo de ajustes ficava decorativo e um saldo deixava de se explicar
   * (§30, a mesma regra do ledger aplicada à comida).
   */
  const ajustarStock = async (item: MenuItem, novaQtd: number) => {
    if (!profileId) return;
    setSavingStock(item.id);
    const { error } = await supabase.rpc("set_menu_item_stock", {
      p_menu_item_id: item.id,
      p_stock_qty: Math.max(0, novaQtd),
      p_track: true,
      p_motivo: t("businessEdit.stockAdjustReason"),
    });
    setSavingStock(null);
    if (error) return toast.error(error.message);
    loadMenu(profileId);
  };

  const desligarStock = async (item: MenuItem) => {
    if (!profileId) return;
    setSavingStock(item.id);
    const { error } = await supabase.rpc("set_menu_item_stock", {
      p_menu_item_id: item.id, p_stock_qty: null, p_track: false,
      p_motivo: t("businessEdit.stockStopReason"),
    });
    setSavingStock(null);
    if (error) return toast.error(error.message);
    loadMenu(profileId);
  };

  const removeMenuItem = async (id: string) => {
    const { error } = await supabase.from("menu_items").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success(t("businessEdit.itemRemoved"));
    if (profileId) loadMenu(profileId);
  };

  const categoryName = (cid: string | null) => menuCategories.find((c) => c.id === cid)?.name ?? t("businessEdit.noCategoryLabel");

  if (loading || fetching) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">{t("businessEdit.loading")}</div>;
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
          <Link to="/painel-loja" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground p-2 -m-2 rounded-md">
            <ArrowLeft className="h-4 w-4" /> {t("businessEdit.statistics")}
          </Link>
          <div className="flex items-center gap-2">
            <LanguageSelector />
            {isAdmin && (
              <Link to="/admin"><Button variant="outline" size="sm">{t("businessEdit.admin")}</Button></Link>
            )}
            <Button variant="ghost" size="sm" onClick={() => signOut().then(() => navigate("/"))} className="gap-1 min-h-11">
              <LogOut className="h-4 w-4" /> {t("businessEdit.logout")}
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 pb-[calc(env(safe-area-inset-bottom))]">
        <h1 className="text-2xl font-bold mb-1 flex items-center gap-2">
          <Store className="h-6 w-6 text-primary" /> {t(standaloneMenu ? "businessEdit.menuTitle" : "businessEdit.myBusiness")}
        </h1>
        <p className="text-sm text-muted-foreground mb-6">
          {t(standaloneMenu ? "businessEdit.menuDesc" : profileId ? "restaurantProducts.settings" : "businessEdit.completeToAppear")}
        </p>

        {profileId && !standaloneMenu && <nav className="mb-4 flex flex-wrap gap-2" aria-label={t("restaurantProducts.settings")}>
          {(["profile", "payments", "visibility", "verification", "cashier-opening", "order-sound"] as const).map((entry) => (
            <Button key={entry} type="button" variant={entry === section ? "default" : "outline"}
              aria-pressed={entry === section} onClick={() => setParams(entry === "profile" ? {} : { section: entry })}>
              {t(entry === "order-sound" ? "restaurantOrderAlert.soundSettings" : entry === "cashier-opening" ? "cashierOpening.title" : `restaurantProducts.${entry}`)}
            </Button>
          ))}
        </nav>}

        {!standaloneMenu && <Card hidden={!!profileId && section !== "profile" && section !== "payments"}>
          <CardHeader><CardTitle className="text-base">{t(section === "payments" ? "restaurantProducts.payments" : "businessEdit.businessData")}</CardTitle></CardHeader>
          <CardContent>
            {pendingPaymentSave && user && <RestaurantStaffPinRecovery
              businessId={profileId ?? ""}
              sensitiveAction={{ confirm: pendingPaymentSave, close: () => setPendingPaymentSave(null) }} />}
            <form onSubmit={save} className="grid gap-4">
              <fieldset hidden={!!profileId && section === "payments"} disabled={!!profileId && section === "payments"} className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <Avatar className="h-20 w-20 rounded-xl self-start">
                  {form.photo_url ? <AvatarImage src={form.photo_url} className="object-cover" /> : null}
                  <AvatarFallback className="rounded-xl bg-primary/10 text-primary text-xl font-bold">
                    {form.name.charAt(0) || "?"}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handlePhotoUpload}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="gap-2 min-h-11 w-full sm:w-auto"
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {t("businessEdit.uploadPhoto")}
                  </Button>
                  <p className="text-[11px] text-muted-foreground mt-1">{t("businessEdit.jpgPngMax")}</p>
                </div>
              </div>
              <Field label={t("businessEdit.nameRequired")}>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label={t("businessEdit.categoryRequired")}>
                <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                  <SelectTrigger><SelectValue placeholder={t("businessEdit.selectCategory")} /></SelectTrigger>
                  <SelectContent>
                    {categories.map((c) => {
                      const cat = c as unknown as string | { id: string; name: string; name_en: string | null; name_fr: string | null };
                      const isStr = typeof cat === "string";
                      const value = isStr ? cat : cat.name;
                      const display = isStr ? cat : getCategoryName(cat, i18n.language);
                      return <SelectItem key={isStr ? cat : cat.id} value={value}>{display}</SelectItem>;
                    })}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={t("businessEdit.phoneRequired")}>
                <Input placeholder={t("businessEdit.phonePlaceholder")} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </Field>
              <Field label={t("businessEdit.prepTime")}>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={480}
                  placeholder="25"
                  value={form.prep_time_minutes}
                  onChange={(e) => setForm({ ...form, prep_time_minutes: e.target.value })}
                />
                <p className="mt-0.5 text-caption text-muted-foreground">{t("businessEdit.prepTimeHint")}</p>
              </Field>
              </fieldset>
              <fieldset hidden={!!profileId && section !== "payments"} disabled={!!profileId && (section !== "payments" || !initialPayment)} className="space-y-4">
              {profileId && !initialPayment && (
                <p className="text-sm text-muted-foreground" role="status">
                  {t(paymentLoadFailed ? "paymentChange.loadError" : "common.loading")}
                </p>
              )}
              {/* Checkout, ponto 3: o dono ESCOLHE como recebe. O cliente vê só o
                  método escolhido (o servidor filtra em get_business_payment_info).
                  Os dois valores ficam guardados: trocar não apaga o outro. */}
              <Field label={t("businessEdit.orangeMoneyHow")}>
                <div className="grid gap-2" role="radiogroup" aria-label={t("businessEdit.orangeMoneyHow")}>
                  {([
                    { v: "codigo", label: t("businessEdit.orangeMoneyCode"), desc: t("businessEdit.orangeMoneyCodeDesc") },
                    { v: "numero", label: t("businessEdit.orangeMoneyNumber"), desc: t("businessEdit.orangeMoneyNumberDesc") },
                    { v: "", label: t("businessEdit.orangeMoneyNone"), desc: t("businessEdit.orangeMoneyNoneDesc") },
                  ] as { v: OrangeMoneyMethod; label: string; desc: string }[]).map((o) => {
                    const escolhido = form.orange_money_method === o.v;
                    return (
                      <button
                        key={o.v || "nenhum"}
                        type="button"
                        role="radio"
                        aria-checked={escolhido}
                        onClick={() => setForm({ ...form, orange_money_method: o.v })}
                        className={`flex items-start gap-3 rounded-xl border-2 p-3 text-left transition-colors ${escolhido ? "border-primary bg-primary/5" : "border-border"}`}
                      >
                        <span className={`mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 flex items-center justify-center ${escolhido ? "border-primary" : "border-muted-foreground/40"}`}>
                          {escolhido && <span className="h-2.5 w-2.5 rounded-full bg-primary" />}
                        </span>
                        <span>
                          <span className="block font-medium">{o.label}</span>
                          <span className="block text-xs text-muted-foreground">{o.desc}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Field>
              {form.orange_money_method === "codigo" && (
                <Field label={t("businessEdit.merchantCode")}>
                  <Input placeholder="#144#32*123456#" value={form.merchant_code} onChange={(e) => setForm({ ...form, merchant_code: e.target.value })} />
                  <p className="text-[10px] text-muted-foreground mt-0.5">{t("businessEdit.merchantCodeHint")}</p>
                </Field>
              )}
              {form.orange_money_method === "numero" && (
                <Field label={t("businessEdit.paymentNumber")}>
                  <Input type="tel" placeholder="955 123 456" value={form.payment_number} onChange={(e) => setForm({ ...form, payment_number: e.target.value })} />
                  <p className="text-[10px] text-muted-foreground mt-0.5">{t("businessEdit.paymentNumberHint")}</p>
                </Field>
              )}
              </fieldset>
              <fieldset hidden={!!profileId && section === "payments"} disabled={!!profileId && section === "payments"} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label={t("businessEdit.locationRequired")}>
                  <Select value={form.location} onValueChange={(v) => setForm({ ...form, location: v })}>
                    <SelectTrigger><SelectValue placeholder={t("businessEdit.select")} /></SelectTrigger>
                    <SelectContent>
                      {locationOptions.map((opt) => (
                        <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              {/* GPS capture without map — product decision: map hidden in Bissau context */}
              {profileId && (
                <div id="ponto-de-recolha" ref={pickupSection} className="space-y-1">
                  <Label>{t("businessEdit.businessLocation")}</Label>
                  <p className="text-[11px] text-muted-foreground -mt-1">{t("businessEdit.businessLocationHint")}</p>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full gap-2"
                    onClick={() => {
                      if (!("geolocation" in navigator)) return toast.error("GPS não disponível");
                      navigator.geolocation.getCurrentPosition(
                        (pos) => {
                          setBusinessLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
                          toast.success(t("businessEdit.locationDetected"));
                        },
                        () => toast.error(t("businessEdit.locationError")),
                        { enableHighAccuracy: true, timeout: 10000 }
                      );
                    }}
                  >
                    <MapPin className="h-4 w-4" />
                    {businessLocation ? t("businessEdit.locationConfirmed") : t("businessEdit.detectLocation")}
                  </Button>
                </div>
              )}
              <Field label={t("businessEdit.description")}>
                <Textarea rows={4} placeholder={t("businessEdit.descriptionPlaceholder")} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </Field>
              <Field label={t("businessEdit.consumptionTitle")}>
                <p className="text-[11px] text-muted-foreground -mt-1">{t("businessEdit.consumptionHint")}</p>
                <div className="flex flex-col gap-2">
                  {CONSUMPTION_OPTIONS.map((opt) => {
                    const active = form.consumption_options.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            consumption_options: active
                              ? form.consumption_options.filter((o) => o !== opt.value)
                              : [...form.consumption_options, opt.value],
                          })
                        }
                        className={
                          "flex items-start gap-2 rounded-lg border p-3 text-left transition-colors " +
                          (active ? "border-primary bg-primary/5" : "hover:bg-muted")
                        }
                      >
                        <span className={
                          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border " +
                          (active ? "border-primary bg-primary" : "border-border")
                        }>
                          {active && <span className="h-2 w-2 rounded-full bg-white" />}
                        </span>
                        <span className="min-w-0">
                          <span className={"block text-sm font-medium " + (active ? "text-primary" : "")}>{t(opt.labelKey)}</span>
                          <span className="block text-[11px] text-muted-foreground">{t(opt.descKey)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Field>
              </fieldset>
              <Button type="submit" disabled={saving || (!!profileId && section === "payments" && !initialPayment)} className="w-full">
                {saving ? t("businessEdit.saving") : profileId ? t("businessEdit.saveChanges") : t("businessEdit.createProfile")}
              </Button>
            </form>
          </CardContent>
        </Card>}

        {standaloneMenu && !profileId && <Button asChild><Link to="/painel-loja/editar">{t("businessDashboard.createProfile")}</Link></Button>}
        {profileId && section === "menu" && (
          <Card className="mt-4">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <UtensilsCrossed className="h-5 w-5 text-primary" /> {t("businessEdit.menuTitle")}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {t("businessEdit.menuDesc")}
              </p>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {promotionItem && profileId && (
                <MenuPromotionDialog
                  item={promotionItem}
                  businessId={profileId}
                  onClose={() => setPromotionItem(null)}
                  onSaved={() => void loadMenu(profileId)}
                />
              )}
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{t("businessEdit.menuCategories")}</h3>
                  {menuCategories.length > 1 && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setCategoryOrder(menuCategories)}>
                      {t("restaurantSetup.orderCategories")}
                    </Button>
                  )}
                </div>
                <ManageList
                  placeholder={t("businessEdit.newCategoryPlaceholder")}
                  items={menuCategories}
                  onAdd={addMenuCategory}
                  onRename={renameMenuCategory}
                  onDelete={(id) => setCategoryToDelete(menuCategories.find((c) => c.id === id) ?? null)}
                  emptyText={t("businessEdit.noCategories")}
                />
              </div>
              <div>
                <h3 className="text-sm font-semibold mb-2">{t("businessEdit.menuItems", { count: menuItems.length })}</h3>
                <form onSubmit={addMenuItem} className="grid gap-3 rounded-lg border p-3 mb-3">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>{t("businessEdit.dishNameRequired")}</Label>
                      <Input value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} placeholder={t("businessEdit.dishPlaceholder")} />
                    </div>
                    <div className="space-y-1">
                      <Label>{t("businessEdit.priceRequired")}</Label>
                      <Input type="number" min="0" step="0.01" value={itemForm.price} onChange={(e) => setItemForm({ ...itemForm, price: e.target.value })} placeholder={t("businessEdit.pricePlaceholder")} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label>{t("businessEdit.menuCategory")}</Label>
                    <Select value={itemForm.category_id} onValueChange={(v) => setItemForm({ ...itemForm, category_id: v })}>
                      <SelectTrigger><SelectValue placeholder={t("businessEdit.noCategory")} /></SelectTrigger>
                      <SelectContent>
                        {menuCategories.map((c) => (
                          <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={itemFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleItemPhotoUpload}
                    />
                    <Button type="button" variant="outline" disabled={itemUploading} onClick={() => itemFileRef.current?.click()} className="gap-2 min-h-11">
                      {itemUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      {itemForm.photo_url ? t("businessEdit.photoChosen") : t("businessEdit.photoOptional")}
                    </Button>
                    {itemForm.photo_url && (
                      <img src={itemForm.photo_url} alt="Prato" className="h-9 w-9 rounded-lg object-cover border" />
                    )}
                  </div>
                  <Button type="submit" className="gap-1 w-full">
                    <Plus className="h-4 w-4" /> {t("businessEdit.addItem")}
                  </Button>
                </form>
                <div className="flex flex-col gap-2">
                  {menuItems.map((item) => (
                    <div key={item.id} className="flex items-center gap-3 rounded-lg border p-2.5">
                      {item.photo_url ? (
                        <img src={item.photo_url} alt={item.name} className="h-11 w-11 rounded-lg object-cover shrink-0" />
                      ) : (
                        <div className="h-11 w-11 rounded-lg bg-muted flex items-center justify-center text-muted-foreground shrink-0">
                          <UtensilsCrossed className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{item.name}</div>
                        {/* Preço e categoria lado a lado, com quebra limpa: com um
                            "·" entre os dois, a categoria comprida descia de linha
                            e o ponto ficava pendurado depois do preço. */}
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                          <span className={isPromotionActive(item) ? "line-through" : ""}>
                            {formatCFA(item.price)}
                          </span>
                          {isPromotionActive(item) && (
                            <>
                              <span className="font-bold text-green-600">
                                {formatCFA(getMenuPrice(item))}
                              </span>
                              <Badge>-{item.promotion_percent}%</Badge>
                            </>
                          )}
                          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">{categoryName(item.category_id)}</Badge>
                        </div>
                        {/* O stock é a quantidade que resta hoje. Não se escreve
                            aqui à mão: passa pela RPC, que regista porque é que
                            mudou (§30 aplicado à comida). */}
                        {item.track_stock ? (
                          // flex-wrap + botões que não encolhem: numa linha só, a
                          // 390-412px os − e + eram espremidos para 18px e o
                          // "Deixar de controlar" ficava por cima do +.
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Button
                              size="icon" variant="outline" className="h-8 w-8 shrink-0"
                              aria-label={t("businessEdit.stockMinus")}
                              disabled={savingStock === item.id || (item.stock_qty ?? 0) <= 0}
                              onClick={() => ajustarStock(item, (item.stock_qty ?? 0) - 1)}
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </Button>
                            <span className={`min-w-[2.5rem] text-center text-sm font-semibold ${(item.stock_qty ?? 0) === 0 ? "text-destructive" : ""}`}>
                              {item.stock_qty ?? 0}
                            </span>
                            <Button
                              size="icon" variant="outline" className="h-8 w-8 shrink-0"
                              aria-label={t("businessEdit.stockPlus")}
                              disabled={savingStock === item.id}
                              onClick={() => ajustarStock(item, (item.stock_qty ?? 0) + 1)}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost" className="h-8 px-2 text-xs"
                              disabled={savingStock === item.id}
                              onClick={() => desligarStock(item)}
                            >
                              {t("businessEdit.stockStopTracking")}
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost" className="mt-1 h-8 px-2 text-xs"
                            disabled={savingStock === item.id}
                            onClick={() => ajustarStock(item, 10)}
                          >
                            {t("businessEdit.stockStartTracking")}
                          </Button>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setPromotionItem(item)}
                          title={t("menuPromotions.manage")}
                          aria-label={t("menuPromotions.manage")}
                        >
                          %
                        </Button>
                        <Button type="button" variant="ghost" size="sm" className="h-11 min-w-11 gap-2 px-2.5 sm:px-3"
                          aria-label={t("businessEdit.editItemLabel", { name: item.name })}
                          title={t("restaurantProducts.edit")}
                          onClick={(event) => {
                            editItemButton.current = event.currentTarget;
                            setItemToEdit(item);
                          }}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          <span className="hidden sm:inline">{t("restaurantProducts.edit")}</span>
                        </Button>
                        <Button variant="ghost" size="icon" className="shrink-0" aria-label={t("common.delete")} onClick={() => setItemToDelete(item)}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
                  {!menuItems.length && <p className="text-sm text-muted-foreground text-center py-4">{t("businessEdit.noItems")}</p>}
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {profileId && section === "verification" && (
          <Card className="mt-4">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                {verificationStatus === "aprovado" && <ShieldCheck className="h-5 w-5 text-success" />}
                {verificationStatus === "pendente" && <ShieldAlert className="h-5 w-5 text-yellow-600" />}
                {verificationStatus === "rejeitado" && <ShieldX className="h-5 w-5 text-destructive" />}
                {verificationStatus === "none" && <ShieldCheck className="h-5 w-5 text-muted-foreground" />}
                {t("businessEdit.verificationTitle")}
              </CardTitle>
              {verificationStatus !== "aprovado" && (
                <p className="text-xs text-muted-foreground">
                  {t("businessEdit.verificationDesc")}
                </p>
              )}
            </CardHeader>
            <CardContent>
              {verificationStatus === "aprovado" && (
                <div className="flex items-center gap-2 text-success-foreground">
                  <ShieldCheck className="h-5 w-5" />
                  <span className="text-sm font-medium">{verificationDescription(verificationStatus)}</span>
                </div>
              )}

              {verificationStatus === "pendente" && (
                <p className="text-sm text-yellow-700">
                  {verificationDescription(verificationStatus)}
                </p>
              )}

              {verificationStatus === "rejeitado" && (
                <div className="mb-3 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                  <p className="font-medium">{verificationDescription(verificationStatus)}</p>
                  {verificationReason && <p className="mt-1">{t("businessEdit.reason", { reason: verificationReason })}</p>}
                </div>
              )}

              {canSubmitVerification(verificationStatus) && (
                <form onSubmit={submitVerification} className="grid gap-4">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <Label>{t("businessEdit.docLabel")}</Label>
                      <input ref={verifyDocRef} type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => setVerifyDoc(e.target.files?.[0] ?? null)} />
                      <Button type="button" variant="outline" className="w-full justify-start gap-2" onClick={() => verifyDocRef.current?.click()}>
                        <FileCheck2 className="h-4 w-4" />
                        {verifyDoc ? verifyDoc.name : t("businessEdit.chooseDoc")}
                      </Button>
                    </div>
                    <div>
                      <Label>{t("businessEdit.selfieLabel")}</Label>
                      <input ref={verifySelfieRef} type="file" accept="image/*" className="hidden" onChange={(e) => setVerifySelfie(e.target.files?.[0] ?? null)} />
                      <Button type="button" variant="outline" className="w-full justify-start gap-2" onClick={() => verifySelfieRef.current?.click()}>
                        <Upload className="h-4 w-4" />
                        {verifySelfie ? verifySelfie.name : t("businessEdit.chooseSelfie")}
                      </Button>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {t("businessEdit.verificationHint")}
                  </p>
                  <Button type="submit" disabled={verifying} className="w-full">
                    {verifying ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {verifying ? t("businessEdit.submitting") : t("businessEdit.submitVerification")}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        )}

        {/* Fase 2.5 — horário e galeria. Componentes à parte porque esta página
            já tem 834 linhas e a auditoria da Fase 1 marcou o crescimento
            destes ficheiros como dívida a não aumentar. */}
        {profileId && section === "order-sound" && <RestaurantOrderSoundSettings key={profileId} businessId={profileId} />}
        {profileId && section === "cashier-opening" && <RestaurantCashierSettings key={profileId} businessId={profileId} />}
        {profileId && section === "visibility" && <div className="space-y-4"><BusinessLocationVoice businessId={profileId} /></div>}
        {profileId && section === "visibility" && <div className="space-y-4"><BusinessHoursEditor businessId={profileId} /></div>}
        {profileId && section === "visibility" && <div className="space-y-4"><BusinessGallery businessId={profileId} /></div>}

        {profileId && (
          <div className="mt-4 flex justify-center">
            <Link to={`/loja/${profileId}`} className="text-xs text-primary hover:underline inline-flex items-center justify-center min-h-11 w-full">
              {t("businessEdit.viewPublic")}
            </Link>
          </div>
        )}

        <Dialog open={categoryOrder !== null} onOpenChange={(open) => { if (!open && !savingCategoryOrder) setCategoryOrder(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("restaurantSetup.orderCategories")}</DialogTitle>
              <DialogDescription>{t("restaurantSetup.orderDescription")}</DialogDescription>
            </DialogHeader>
            <ol className="max-h-[50vh] space-y-2 overflow-y-auto">
              {categoryOrder?.map((category, index) => (
                <li key={category.id} className="flex items-center gap-2 rounded-md border px-3 py-1">
                  <span className="min-w-0 flex-1 break-words">{category.name}</span>
                  <Button type="button" variant="ghost" size="icon" disabled={savingCategoryOrder || index === 0}
                    aria-label={t("restaurantSetup.moveUp", { name: category.name })} onClick={() => moveMenuCategory(index, index - 1)}>
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" disabled={savingCategoryOrder || index === categoryOrder.length - 1}
                    aria-label={t("restaurantSetup.moveDown", { name: category.name })} onClick={() => moveMenuCategory(index, index + 1)}>
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ol>
            <DialogFooter>
              <Button type="button" disabled={savingCategoryOrder} onClick={() => void saveMenuCategoryOrder()}>
                {t("restaurantSetup.saveOrder")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {profileId && itemToEdit && section === "menu" && (
          <EditMenuItemDialog
            businessId={profileId}
            item={itemToEdit}
            uploadPhoto={uploadMenuItemPhoto}
            onClose={() => setItemToEdit(null)}
            onCloseAutoFocus={() => editItemButton.current?.focus()}
            onSaved={(updated) => {
              setMenuItems((items) => {
                const next = items.map((item) => item.id === updated.id ? { ...item, ...updated } : item);
                return updated.name === itemToEdit.name ? next : next.sort((a, b) => a.name.localeCompare(b.name));
              });
            }}
          />
        )}

        <ConfirmDialog
          open={categoryToDelete !== null}
          onOpenChange={(o) => { if (!o) setCategoryToDelete(null); }}
          title={t("businessEdit.deleteCategory")}
          description={t("businessEdit.deleteCategoryConfirm")}
          confirmLabel={t("businessEdit.delete")}
          destructive
          onConfirm={() => {
            if (categoryToDelete) removeMenuCategory(categoryToDelete.id);
            setCategoryToDelete(null);
          }}
        />

        <ConfirmDialog
          open={itemToDelete !== null}
          onOpenChange={(o) => { if (!o) setItemToDelete(null); }}
          title={t("businessEdit.removeItem")}
          description={itemToDelete ? t("businessEdit.removeItemConfirm", { name: itemToDelete.name }) : ""}
          confirmLabel={t("businessEdit.remove")}
          destructive
          onConfirm={() => {
            if (itemToDelete) removeMenuItem(itemToDelete.id);
            setItemToDelete(null);
          }}
        />
      </main>
    </div>
  );
};

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="space-y-1">
    <Label>{label}</Label>
    {children}
  </div>
);

export default BusinessDashboard;
