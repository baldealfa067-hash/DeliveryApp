import { useTranslation } from "react-i18next";

const productCategories = ["kitchen", "bar"];

export function SpendingCategory({ value, onChange }: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return <label className="block space-y-1 text-sm">{t("restaurantOps.spendingCategory")}
    <select className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t("restaurantOps.uncategorized")}</option>
      {value && !productCategories.includes(value) && (
        <option value={value} disabled>{t(`restaurantOps.${value}`)}</option>
      )}
      {productCategories.map((category) => <option key={category} value={category}>{t(`restaurantOps.${category}`)}</option>)}
    </select>
  </label>;
}
