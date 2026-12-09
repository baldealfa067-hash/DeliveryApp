import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { formatCFA } from "@/lib/format";

type Product = Database["public"]["Tables"]["restaurant_products"]["Row"];
type Recipe = Database["public"]["Functions"]["get_restaurant_recipe"]["Returns"];
type DraftLine = { product_id: string; quantity: string; unit: string };
const selectClass = "min-h-10 w-full rounded-md border bg-background px-2 text-sm";

export function RestaurantRecipes({ businessId, onProducts }: { businessId: string; onProducts: () => void }) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState("");
  const menu = useQuery({
    queryKey: ["restaurant-recipe-menu", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.from("menu_items").select("id,name,price")
        .eq("business_id", businessId).order("name").order("id");
      if (error) throw error;
      return data;
    },
  });
  const products = useQuery({
    queryKey: ["restaurant-products", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_products").select("*")
        .eq("business_id", businessId).order("name").order("id");
      if (error) throw error;
      return data;
    },
  });
  const recipe = useQuery({
    queryKey: ["restaurant-recipe", businessId, selected],
    enabled: !!selected,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_recipe", {
        p_business_id: businessId, p_menu_item_id: selected,
      });
      if (error) throw error;
      return data;
    },
  });
  const dish = menu.data?.find((item) => item.id === selected);
  return <section className="min-w-0 space-y-4">
    <h2 className="text-2xl font-semibold">{t("restaurantRecipes.title")}</h2>
    {(menu.isPending || products.isPending || (dish && recipe.isPending)) && <p role="status">{t("admin.loading")}</p>}
    {(menu.isError || products.isError || recipe.isError) && <Button variant="outline" onClick={() => {
      if (menu.isError) void menu.refetch();
      if (products.isError) void products.refetch();
      if (recipe.isError) void recipe.refetch();
    }}>{t("common.tryAgain")}</Button>}
    {menu.data && products.data && <>
      {menu.data.length ? <label className="block max-w-md space-y-1 text-sm">
        <span>{t("restaurantRecipes.menuItem")}</span>
        <select value={selected} className={selectClass} onChange={(event) => setSelected(event.target.value)}>
          <option value="">{t("restaurantRecipes.chooseMenuItem")}</option>
          {menu.data.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label> : <Button asChild variant="outline"><Link to="/painel-loja/menu">{t("restaurantPos.manageMenu")}</Link></Button>}
      {!products.data.some((product) => product.kind === "ingredient") && <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">{t("restaurantRecipes.noIngredients")}</p>
        <Button variant="outline" onClick={onProducts}>{t("restaurantProducts.title")}</Button>
      </div>}
      {dish && recipe.data && <RecipeEditor key={dish.id} businessId={businessId} dish={dish} products={products.data} recipe={recipe.data} />}
    </>}
  </section>;
}

function RecipeEditor({ businessId, dish, products, recipe }: {
  businessId: string;
  dish: { id: string; price: number };
  products: Product[];
  recipe: Recipe;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<DraftLine[] | null>(null);
  const [ingredientId, setIngredientId] = useState("");
  const rows = draft ?? recipe.map(({ product_id, quantity, unit }) => ({ product_id, quantity: String(quantity), unit }));
  const ingredients = products.filter((product) => product.kind === "ingredient" && !rows.some((line) => line.product_id === product.id));
  const byId = new Map(products.map((product) => [product.id, product]));
  const cost = recipe.length && recipe.every((line) => line.unit_cost !== null)
    ? recipe.reduce((sum, line) => sum + line.quantity * (line.unit_cost ?? 0), 0) : null;
  const margin = cost === null ? null : dish.price - cost;
  const marginRate = margin === null || dish.price <= 0 ? "" : new Intl.NumberFormat(i18n.language, {
    style: "percent", maximumFractionDigits: 1,
  }).format(margin / dish.price);
  const valid = rows.every((line) => {
    const product = byId.get(line.product_id);
    return product?.kind === "ingredient" && product.unit === line.unit
      && /^\d{1,9}(?:[.,]\d{1,3})?$/.test(line.quantity) && Number(line.quantity.replace(",", ".")) > 0;
  });
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("save_restaurant_recipe", {
        p_business_id: businessId, p_menu_item_id: dish.id,
        p_lines: rows.map((line) => ({ ...line, quantity: Number(line.quantity.replace(",", ".")) })),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["restaurant-recipe", businessId, dish.id] });
      setDraft(null);
      toast.success(t("restaurantRecipes.saved"));
    },
    onError: (error) => toast.error(error.message),
  });
  const update = (index: number, fields: Partial<DraftLine>) =>
    setDraft(rows.map((line, i) => i === index ? { ...line, ...fields } : line));

  return <div className="space-y-4">
    <div className="grid gap-2 rounded-xl border bg-card p-4 sm:grid-cols-3">
      <p className="text-sm">{t("restaurantRecipes.salePrice")} <strong className="block">{formatCFA(dish.price)}</strong></p>
      <p className="text-sm">{t("restaurantRecipes.portionCost")} <strong className="block">{cost === null ? "—" : formatCFA(Math.round(cost))}</strong></p>
      <p className="text-sm">{t("restaurantRecipes.grossMargin")} <strong className="block">
        {margin === null ? "—" : formatCFA(Math.round(margin))}{marginRate && ` (${marginRate})`}
      </strong></p>
      {recipe.length > 0 && <p className="text-xs text-muted-foreground sm:col-span-3">
        {t(cost === null ? "restaurantRecipes.missingCost" : "restaurantRecipes.latestPurchase")}
      </p>}
    </div>
    <form className="space-y-3 rounded-xl border bg-card p-4" onSubmit={(event) => {
      event.preventDefault();
      if (draft && valid && !save.isPending) save.mutate();
    }}>
      <h3 className="font-semibold">{t("restaurantRecipes.perPortion")}</h3>
      <ul className="divide-y">
        {rows.map((line, index) => {
          const product = byId.get(line.product_id);
          const name = product?.name ?? t("restaurantRecipes.unavailableIngredient");
          return <li key={line.product_id} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 text-sm">
                <span className="break-words font-medium">{name}</span>
                <span className="flex items-center gap-2">
                  <Input className="w-24" inputMode="decimal" required maxLength={13} value={line.quantity}
                    aria-label={t("restaurantRecipes.quantityFor", { name })} disabled={save.isPending}
                    onChange={(event) => update(index, { quantity: event.target.value })} />
                  <span>{line.unit}</span>
                </span>
              </label>
              <Button type="button" variant="ghost" size="icon" disabled={save.isPending}
                aria-label={t("restaurantRecipes.removeIngredient", { name })}
                onClick={() => setDraft(rows.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button>
            </div>
            {product && product.unit !== line.unit && <Button type="button" size="sm" variant="outline" disabled={save.isPending}
              onClick={() => update(index, { unit: product.unit, quantity: "" })}>
              {t("restaurantRecipes.replaceUnit", { unit: product.unit })}
            </Button>}
            {product && product.kind !== "ingredient" && <p className="text-xs text-destructive">{t("restaurantRecipes.unavailableIngredient")}</p>}
          </li>;
        })}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-40 flex-1 space-y-1 text-sm">
          <span>{t("restaurantProducts.ingredient")}</span>
          <select className={selectClass} value={ingredientId} disabled={!ingredients.length || save.isPending}
            onChange={(event) => setIngredientId(event.target.value)}>
            <option value="">{t("restaurantRecipes.chooseIngredient")}</option>
            {ingredients.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.unit}</option>)}
          </select>
        </label>
        <Button type="button" variant="outline" disabled={!ingredientId || rows.length >= 100 || save.isPending}
          onClick={() => {
            const ingredient = ingredients.find((item) => item.id === ingredientId);
            if (!ingredient) return;
            setDraft([...rows, { product_id: ingredient.id, quantity: "", unit: ingredient.unit }]);
            setIngredientId("");
          }}><Plus className="mr-1 h-4 w-4" />{t("restaurantRecipes.addIngredient")}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!draft || !valid || save.isPending}>{t("common.save")}</Button>
        {draft && <p className="text-xs text-muted-foreground">{t("restaurantRecipes.recalculate")}</p>}
      </div>
    </form>
  </div>;
}
