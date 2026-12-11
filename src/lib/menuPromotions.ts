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

  // Arredondamento comercial em FCFA.
  const numerator =
    BigInt(priceCents) * BigInt(10000 - percentBasis);

  const roundedCents =
    (numerator + BigInt(5000)) / BigInt(10000);

  if (priceCents <= 0) return item.price;

  if (roundedCents < BigInt(5000)) {
    return Math.min(
      item.price,
      Math.max(1, Number(roundedCents / BigInt(100)))
    );
  }

  return Number(
    roundedCents / BigInt(5000)
  ) * 50;
}
