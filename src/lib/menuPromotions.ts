export type PromotionFields = {
  price: number;
  promotion_enabled?: boolean | null;
  promotion_percent?: number | null;
  promotion_starts_at?: string | null;
  promotion_ends_at?: string | null;
};

export function isPromotionActive(
  item: PromotionFields,
  now = Date.now()
): boolean {
  const percent = Number(item.promotion_percent ?? 0);

  if (!item.promotion_enabled) return false;
  if (!Number.isFinite(percent)) return false;
  if (percent < 1 || percent > 99) return false;

  if (
    item.promotion_starts_at &&
    !(Date.parse(item.promotion_starts_at) <= now)
  ) return false;

  if (
    item.promotion_ends_at &&
    !(Date.parse(item.promotion_ends_at) > now)
  ) return false;

  return true;
}

export function getMenuPrice(
  item: PromotionFields,
  now = Date.now()
): number {
  if (!isPromotionActive(item, now)) {
    return item.price;
  }

  const priceCents = Math.round(item.price * 100);
  const percentBasis = Math.round(
    Number(item.promotion_percent) * 100
  );

  return Math.round(
    priceCents * (10000 - percentBasis) / 10000
  ) / 100;
}
