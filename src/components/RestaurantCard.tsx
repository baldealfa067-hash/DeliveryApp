import { useState } from "react";
import { Link } from "react-router-dom";
import { BadgeCheck, Clock, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useBusinessCategories } from "@/hooks/useProviders";
import { translateCategoryName } from "@/lib/categoryI18n";
import { cn } from "@/lib/utils";

interface RestaurantCardProps {
  id: string;
  name: string;
  category: string;
  location: string;
  photo_url?: string | null;
  prep_time_minutes?: number | null;
  is_verified?: boolean | null;
  avgRating?: number | null;
  reviewCount?: number;
  abertoAgora?: boolean;
  prominent?: boolean;
  priority?: boolean;
}

export function RestaurantCard({
  id, name, category, location, photo_url, prep_time_minutes, is_verified,
  avgRating, reviewCount = 0, abertoAgora, prominent, priority,
}: RestaurantCardProps) {
  const { t, i18n } = useTranslation();
  const { data: categories = [] } = useBusinessCategories();
  const displayCategory = translateCategoryName(category, categories, i18n.language);
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const cover = photo_url !== failedPhoto ? photo_url : null;
  const showPrepTime = prep_time_minutes != null && prep_time_minutes > 0;
  const showRating = avgRating != null && reviewCount > 0;

  return (
    <Link to={`/loja/${id}`} aria-label={t("explore.viewRestaurantMenu", { name })}
      className="group block h-full min-w-0 overflow-hidden rounded-2xl border bg-card shadow-soft hover:border-primary/40 hover:shadow-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
      <div className={cn("relative w-full bg-muted", prominent ? "aspect-[16/9]" : "aspect-[2/1]")}>
        {cover ? <img src={cover} alt="" loading={priority ? "eager" : "lazy"} decoding="async"
          onError={() => setFailedPhoto(cover)} className="h-full w-full object-cover" />
          : <div aria-hidden="true" className="grid h-full w-full place-items-center bg-primary/10 text-5xl font-bold text-primary">
            {name.charAt(0).toUpperCase()}
          </div>}
        {abertoAgora !== undefined && (
          <span className={cn("absolute left-3 top-3 rounded-full px-3 py-1 text-xs font-semibold shadow-card",
            abertoAgora ? "bg-emerald-800 text-white" : "bg-ink text-ink-foreground")}>
            {abertoAgora ? t("businessHours.open") : t("businessHours.closed")}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 p-3 sm:p-4">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1.5 text-lg font-bold leading-tight">
            <span className="min-w-0 break-words">{name}</span>
            {is_verified && <BadgeCheck className="h-5 w-5 shrink-0 text-primary"
              aria-label={t("providerCardExtra.verifiedLabel")} />}
          </h2>
          <p className="mt-1 break-words text-sm text-muted-foreground">{[displayCategory, location].filter(Boolean).join(" · ")}</p>
        </div>
        <span className="inline-flex min-h-10 shrink-0 items-center rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground">
          {t("explore.viewMenu")}
        </span>
        {(showPrepTime || showRating) && <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {showPrepTime && <span className="inline-flex items-center gap-1.5">
            <Clock className="h-4 w-4" aria-hidden="true" />
            {t("explore.preparationEstimate", { minutes: prep_time_minutes })}
          </span>}
          {showRating && <span className="inline-flex items-center gap-1.5" aria-label={t("explore.ratingLabel", { rating: avgRating, count: reviewCount })}>
            <Star className="h-4 w-4 fill-yellow-300 text-yellow-700" aria-hidden="true" />
            <strong className="text-foreground">{avgRating.toLocaleString(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</strong>
            <span>({reviewCount})</span>
          </span>}
        </div>}
      </div>
    </Link>
  );
}
