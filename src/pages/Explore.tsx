import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, MapPin, SearchX, WifiOff } from "lucide-react";
import { RestaurantCard } from "@/components/RestaurantCard";
import { RestaurantCardSkeleton } from "@/components/RestaurantCardSkeleton";
import { EmptyState } from "@/components/EmptyState";
import { getCategoryName } from "@/lib/categoryI18n";
import { Pagination } from "@/components/Pagination";
import { useProviders, useBusinessCategories } from "@/hooks/useProviders";
import { useBairros } from "@/hooks/useBairros";
import { useBusinessesOpen } from "@/hooks/useBusinessesOpen";
import { BAIRROS_FILTER } from "@/lib/locations";
import { getPageCount, paginateArray } from "@/lib/pagination";
import { useTranslation } from "react-i18next";

const PAGE_SIZE = 10;
const cardsGrid = "grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3";
const categoryButton = "shrink-0 min-h-11 whitespace-nowrap rounded-full border bg-card px-4 py-2 text-sm font-medium hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground";

type SectionKey = "lojas";

const Explore = () => {
  const { t, i18n } = useTranslation();
  const SECTIONS = [
    { key: "lojas" as const, label: t("explore.shopsTitle"), short: t("explore.shopsShort") },
  ] as const;
  const [searchParams, setSearchParams] = useSearchParams();
  const tipoParam = searchParams.get("tipo");
  const section: SectionKey = SECTIONS.some((s) => s.key === tipoParam)
    ? (tipoParam as SectionKey)
    : "lojas";
  const activeCategory = searchParams.get("categoria") || "";
  const qParam = searchParams.get("q") || "";
  const [search, setSearch] = useState(qParam);
  const [location, setLocation] = useState(BAIRROS_FILTER[0]);
  const [page, setPage] = useState(1);

  const { data: providers = [], isLoading: loadingProviders, error: providersError, refetch } = useProviders("business");
  const { data: businessCategories = [] } = useBusinessCategories();
  const { data: bairros = [] } = useBairros();
  const bairroOptions = bairros.length ? [BAIRROS_FILTER[0], ...bairros] : BAIRROS_FILTER;
  const displayBairro = (loc: string) => (loc === BAIRROS_FILTER[0] ? t("common.allNeighborhoods") : loc);

  // Quantos restaurantes tem cada categoria. Serve para pôr as mais usadas à
  // frente na grelha — sem filtros aplicados, para a ordem não dançar enquanto
  // se pesquisa. É o total real, não uma estimativa.
  const categoryCounts = providers.reduce<Record<string, number>>((acc, p) => {
    acc[p.category] = (acc[p.category] ?? 0) + 1;
    return acc;
  }, {});

  const categories = [...businessCategories].sort((a, b) =>
    (categoryCounts[b.name] ?? 0) - (categoryCounts[a.name] ?? 0) || a.name.localeCompare(b.name)
  );

  // Sync q param to search state on mount
  useEffect(() => {
    if (qParam) setSearch(qParam);
  }, [qParam]);

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [search, location, activeCategory, section]);

  const setCategory = (cat: string) => {
    const params: Record<string, string> = { tipo: section };
    if (cat) params.categoria = cat;
    if (search) params.q = search;
    setSearchParams(params);
  };

  const clearFilters = () => {
    setSearch("");
    setLocation(BAIRROS_FILTER[0]);
    setSearchParams({ tipo: section });
  };

  const hasFilters = Boolean(search || activeCategory) || location !== BAIRROS_FILTER[0];

  const current = SECTIONS.find((s) => s.key === section)!;

  const filtered = providers.filter((p) => {
    const matchCat = !activeCategory || p.category === activeCategory;
    const matchSearch =
      !search ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.location.toLowerCase().includes(search.toLowerCase()) ||
      p.category.toLowerCase().includes(search.toLowerCase());
    const matchLocation =
      location === BAIRROS_FILTER[0] ||
      p.location.toLowerCase().includes(location.toLowerCase());
    return matchCat && matchSearch && matchLocation;
  });

  const pageCount = getPageCount(filtered.length, PAGE_SIZE);
  const paginated = paginateArray(filtered, page, PAGE_SIZE);

  // Só a página visível: uma chamada para os cartões que se estão a ver.
  const { data: abertos = {} } = useBusinessesOpen(paginated.map((p) => p.id));

  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 pt-3 sm:space-y-5 sm:px-6 sm:pt-5">
      <Select value={location} onValueChange={setLocation}>
        <SelectTrigger aria-label={t("explore.restaurantNeighborhood")} className="h-auto min-h-14 justify-between gap-3 rounded-xl bg-card px-3 sm:max-w-sm">
          <div className="flex min-w-0 items-center gap-3 text-left">
            <MapPin className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{t("explore.restaurantNeighborhood")}</p>
              <div className="truncate text-sm font-semibold"><SelectValue /></div>
            </div>
          </div>
        </SelectTrigger>
        <SelectContent>
          {bairroOptions.map((name) => <SelectItem key={name} value={name}>{displayBairro(name)}</SelectItem>)}
        </SelectContent>
      </Select>

      <div className="relative sm:max-w-xl">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
          placeholder={t("common.searchPlaceholder")} aria-label={t("common.searchPlaceholder")}
          className="h-12 rounded-xl bg-card pl-11 text-base" />
      </div>

      {categories.length > 0 && <div role="group" aria-label={t("explore.categories")}
        className="flex min-w-0 max-w-full flex-nowrap gap-2 overflow-x-auto overscroll-x-contain px-1 pb-2 pt-1">
        <button type="button" className={categoryButton} aria-pressed={!activeCategory}
          onClick={() => setCategory("")}>{t("common.all")}</button>
        {categories.map((category) => (
          <button type="button" className={categoryButton} key={category.id} aria-pressed={category.name === activeCategory}
            onClick={() => setCategory(category.name)}>
            {getCategoryName(category, i18n.language)}
          </button>
        ))}
      </div>}

      <h1 className="text-2xl font-bold tracking-tight sm:text-display">{current.label}</h1>

      {loadingProviders ? (
        <div className={cardsGrid} role="status" aria-label={t("admin.loading")}>
          {Array.from({ length: 3 }, (_, index) => <RestaurantCardSkeleton key={index} />)}
        </div>
      ) : providersError ? (
        <EmptyState icon={WifiOff} tone="problem" title={t("explore.errorTitle")} description={t("explore.errorHint")}
          action={{ label: t("common.tryAgain"), onClick: () => refetch() }} />
      ) : filtered.length === 0 ? (
        <EmptyState icon={SearchX} title={t("explore.emptyTitle")} description={t("explore.emptyHint")}
          action={hasFilters ? { label: t("explore.clearFilters"), onClick: clearFilters } : undefined} />
      ) : (
        <>
          <div className={filtered.length === 1 ? "max-w-xl" : cardsGrid}>
            {paginated.map((restaurant, index) => (
              <RestaurantCard key={restaurant.id} {...restaurant} prominent={filtered.length === 1} priority={index === 0}
                abertoAgora={abertos[restaurant.id]} />
            ))}
          </div>
          <Pagination page={page} pageCount={pageCount} total={filtered.length} onPageChange={setPage} />
        </>
      )}
    </main>
  );
};

export default Explore;
