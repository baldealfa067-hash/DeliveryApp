import { describe, expect, it } from "vitest";
import {
  getMenuPrice,
  isPromotionActive,
} from "./menuPromotions";

const now = Date.parse("2026-12-11T12:00:00Z");

const product = {
  price: 5000,
  promotion_enabled: true,
  promotion_percent: 20,
};

describe("Promocoes do menu", () => {
  it("aplica desconto de 20%", () => {
    expect(getMenuPrice(product, now)).toBe(4000);
  });

  it("aplica desconto de 50%", () => {
    expect(getMenuPrice({
      ...product,
      promotion_percent: 50,
    }, now)).toBe(2500);
  });

  it("preserva preco sem promocao", () => {
    expect(getMenuPrice({
      ...product,
      promotion_enabled: false,
    }, now)).toBe(5000);
  });

  it("ignora promocao expirada", () => {
    expect(getMenuPrice({
      ...product,
      promotion_ends_at: "2026-12-10T12:00:00Z",
    }, now)).toBe(5000);
  });

  it("ignora promocao futura", () => {
    expect(getMenuPrice({
      ...product,
      promotion_starts_at: "2026-12-12T12:00:00Z",
    }, now)).toBe(5000);
  });

  it("bloqueia desconto negativo", () => {
    expect(isPromotionActive({
      ...product,
      promotion_percent: -20,
    }, now)).toBe(false);
  });

  it("bloqueia desconto de 100%", () => {
    expect(isPromotionActive({
      ...product,
      promotion_percent: 100,
    }, now)).toBe(false);
  });

  it("permite promocao sem data de termino", () => {
    expect(isPromotionActive(product, now)).toBe(true);
  });

  it("calcula descontos decimais", () => {
    expect(getMenuPrice({
      ...product,
      promotion_percent: 12.5,
    }, now)).toBe(4375);
  });

  it("termina promocao na hora definida", () => {
    expect(isPromotionActive({
      ...product,
      promotion_ends_at: "2026-12-11T12:00:00Z",
    }, now)).toBe(false);
  });
});
