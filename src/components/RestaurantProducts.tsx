import { RestaurantProductPreparation } from "@/components/RestaurantProductPreparation";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SpendingCategory } from "@/components/SpendingCategory";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { searchKey } from "@/lib/searchKey";

type Product = Database["public"]["Tables"]["restaurant_products"]["Row"];
const units = ["un", "kg", "g", "L", "mL", "garrafa", "caixa", "pacote", "saco"] as const;
const kinds = ["resale", "ingredient", "consumable"] as const;
const emptyProduct: Omit<Product, "id" | "business_id" | "track_inventory" | "inventory_qty"> = { name: "", unit: "un", kind: "resale", menu_item_id: null, spending_category: null, purchase_by_weight: false };

export function RestaurantProducts({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  return <section className="min-w-0 space-y-4">
    <h2 className="text-2xl font-semibold">{t("restaurantProducts.title")}</h2>
    <Tabs defaultValue="catalog">
      <TabsList className="h-auto flex-wrap justify-start">
        <TabsTrigger value="catalog">{t("restaurantPreparation.catalogTab")}</TabsTrigger>
        <TabsTrigger value="preparation">{t("restaurantPreparation.routingTab")}</TabsTrigger>
      </TabsList>
      <TabsContent value="catalog"><RestaurantProductCatalog businessId={businessId} /></TabsContent>
      <TabsContent value="preparation"><RestaurantProductPreparation businessId={businessId} /></TabsContent>
    </Tabs>
  </section>;
}

function RestaurantProductCatalog({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [customUnit, setCustomUnit] = useState(false);
  const [editing, setEditing] = useState<(typeof emptyProduct & { id?: string }) | null>(null);
  const productsKey = ["restaurant-products", businessId];
  const products = useQuery({
    queryKey: productsKey,
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_products").select("*")
        .eq("business_id", businessId).order("name").order("id");
      if (error) throw error;
      return data;
    },
  });
  const menu = useQuery({
    queryKey: ["restaurant-product-menu", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.from("menu_items").select("id,name")
        .eq("business_id", businessId).order("name");
      if (error) throw error;
      return data;
    },
  });
  const save = useMutation({
    mutationFn: async ({ id, name, unit, kind, menu_item_id, spending_category, purchase_by_weight }: NonNullable<typeof editing>) => {
      const fields = { name: name.trim(), unit: unit.trim(), kind, menu_item_id, spending_category,
        purchase_by_weight, ...(purchase_by_weight ? { track_inventory: true } : {}) };
      const { error } = id
        ? await supabase.from("restaurant_products").update(fields).eq("business_id", businessId).eq("id", id).select("id").single()
        : await supabase.from("restaurant_products").insert({ ...fields, business_id: businessId });
      if (error) throw error;
    },
    onSuccess: () => {
      setEditing(null);
      void qc.invalidateQueries({ queryKey: productsKey });
      void qc.invalidateQueries({ queryKey: ["restaurant-recipe", businessId] });
      toast.success(t("restaurantProducts.saved"));
    },
    onError: (error) => toast.error("code" in error && error.code === "23505" ? t("restaurantProducts.alreadyLinked") : error.message),
  });
  const rows = products.data ?? [];
  const menuNames = new Map(menu.data?.map((item) => [item.id, item.name]));
  const unavailableLinks = new Set(rows.filter((item) => item.id !== editing?.id).map((item) => item.menu_item_id));
  const existing = rows.find((item) => item.id === editing?.id);
  const needsNewProduct = !!existing?.inventory_qty && (existing.unit !== "un" || !Number.isInteger(existing.inventory_qty));
  const matched = rows.filter((item) => searchKey(item.name).includes(searchKey(search)));

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">{t("restaurantProducts.description")}</p>
        </div>
        <Button onClick={() => { setCustomUnit(false); setEditing(emptyProduct); }}><Plus className="mr-2 h-4 w-4" />{t("restaurantProducts.add")}</Button>
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden />
        <Input type="search" aria-label={t("manualOrder.searchProducts")} placeholder={t("manualOrder.searchProducts")}
          className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      {products.isPending && <p role="status">{t("admin.loading")}</p>}
      {products.isError && <Button variant="outline" onClick={() => void products.refetch()}>{t("common.tryAgain")}</Button>}
      {products.isSuccess && matched.length === 0 && <p className="text-sm text-muted-foreground">{t("restaurantProducts.empty")}</p>}
      {matched.length > 0 && <ul className="divide-y rounded-xl border bg-card px-4">
        {matched.map((item) => <ProductRow key={item.id} item={item}
          menuName={item.menu_item_id ? menuNames.get(item.menu_item_id) : undefined} onEdit={() => { setCustomUnit(false); setEditing(item); }} />)}
      </ul>}
      <Dialog open={!!editing} onOpenChange={(open) => { if (!open && !save.isPending) setEditing(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          {editing && <>
            <DialogHeader>
              <DialogTitle>{t(editing.id ? "restaurantProducts.edit" : "restaurantProducts.add")}</DialogTitle>
              <DialogDescription>{t("restaurantProducts.description")}</DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={(event) => {
              event.preventDefault();
              if (editing.name.trim() && editing.unit.trim() && !save.isPending) save.mutate(editing);
            }}>
              <label className="block space-y-1 text-sm">
                <span>{t("restaurantProducts.name")}</span>
                <Input required maxLength={120} value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-2">
                  <label className="block space-y-1 text-sm">
                    <span>{t("restaurantProducts.unit")}</span>
                    <select className="h-10 w-full rounded-md border bg-background px-2"
                      disabled={editing.purchase_by_weight} value={customUnit ? "" : editing.unit} onChange={(event) => {
                        const unit = event.target.value;
                        setCustomUnit(unit === "");
                        setEditing({ ...editing, unit });
                      }}>
                      {units.map((unit) => <option key={unit} value={unit}>{t(`restaurantProducts.units.${unit}`)}</option>)}
                      {!customUnit && editing.unit && !units.some((unit) => unit === editing.unit) &&
                        <option value={editing.unit}>{editing.unit}</option>}
                      <option value="">{t("restaurantProducts.otherUnit")}</option>
                    </select>
                  </label>
                  {customUnit && <label className="block space-y-1 text-sm">
                    <span>{t("restaurantProducts.customUnit")}</span>
                    <Input required maxLength={30} value={editing.unit}
                      onChange={(event) => setEditing({ ...editing, unit: event.target.value })} />
                  </label>}
                </div>
                <label className="block space-y-1 text-sm">
                  <span>{t("restaurantProducts.kind")}</span>
                  <select className="h-10 w-full rounded-md border bg-background px-2" value={editing.kind}
                    onChange={(event) => setEditing({ ...editing, kind: event.target.value, purchase_by_weight: editing.purchase_by_weight && event.target.value === "ingredient" })}>
                    {kinds.map((kind) => <option key={kind} value={kind}>{t(`restaurantProducts.${kind}`)}</option>)}
                  </select>
                </label>
              </div>
              <SpendingCategory value={editing.spending_category ?? ""}
                onChange={(value) => setEditing({ ...editing, spending_category: value || null })} />
              <label className="block space-y-1 text-sm">
                <span>{t("restaurantProducts.linkMenu")}</span>
                <select className="h-10 w-full rounded-md border bg-background px-2" value={editing.menu_item_id ?? ""}
                  disabled={editing.purchase_by_weight || products.isPending || products.isError || menu.isPending || menu.isError}
                  onChange={(event) => setEditing({ ...editing, menu_item_id: event.target.value || null })}>
                  <option value="">{t("restaurantProducts.noMenuLink")}</option>
                  {menu.data?.map((item) => <option key={item.id} value={item.id} disabled={unavailableLinks.has(item.id)}>{item.name}</option>)}
                </select>
              </label>
              {menu.isError && <p className="text-sm text-muted-foreground">{t("restaurantProducts.menuLoadFailed")}</p>}
              {editing.kind === "ingredient" && !editing.menu_item_id && <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={editing.purchase_by_weight} disabled={needsNewProduct}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      if (checked) setCustomUnit(false);
                      setEditing({ ...editing, purchase_by_weight: checked, unit: checked ? "un" : editing.unit });
                    }} />
                  {t("restaurantStock.buyByWeight")}
                </label>
                <p className="text-xs text-muted-foreground">
                  {t(needsNewProduct ? "restaurantStock.existingBalance" : "restaurantStock.weightHint")}
                </p>
              </div>}
              <div className="flex flex-wrap justify-between gap-2">
                <Button asChild variant="outline"><Link to="/painel-loja/menu">{t("restaurantPos.manageMenu")}</Link></Button>
                <Button disabled={save.isPending || !editing.name.trim() || !editing.unit.trim()}>{t("common.save")}</Button>
              </div>
            </form>
          </>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ProductRow({ item, menuName, onEdit }: { item: Product; menuName?: string; onEdit: () => void }) {
  const { t } = useTranslation();
  return <li className="flex flex-wrap items-center justify-between gap-2 py-3">
    <div className="min-w-0">
      <p className="break-words font-medium">{item.name}</p>
      <p className="text-sm text-muted-foreground">{t(`restaurantProducts.${item.kind}`)} · {item.unit} · {t(`restaurantOps.${item.spending_category ?? "uncategorized"}`)} · {menuName ?? (item.menu_item_id ? t("restaurantProducts.linkMenu") : t("restaurantProducts.noMenuLink"))}</p>
      {item.purchase_by_weight && <p className="text-xs text-muted-foreground">{t("restaurantStock.buyByWeight")}</p>}
    </div>
    <Button variant="outline" size="sm" onClick={onEdit}>{t("restaurantProducts.edit")}</Button>
  </li>;
}
