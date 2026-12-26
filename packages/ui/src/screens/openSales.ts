import { useCallback, useEffect, useRef, useState } from "react";
import {
  cleanNote, isDiscountValid, isPricedSaleValid, MAX_QUANTITY, NO_SPECIALS, priceSale, QUANTITY_SCALE, stockQuantity,
  type ComboItem, type Discount, type Presentation, type PriceBook, type PricedSale, type Product, type Tax,
} from "@cruzventa/core";
import type { OpenLine, OpenSale, SaleCustomer } from "@cruzventa/db";
import { useApp } from "../context.tsx";

const newSale = (others: OpenSale[]): OpenSale => {
  let slot = 1;
  while (others.some((sale) => sale.slot === slot)) slot++;
  return { id: crypto.randomUUID(), slot, lines: [], discount: null, customer: null, note: "", priceListId: null, points: 0 };
};

/** How much of each product a sale takes out, in all its presentations and inside its combos. */
export function takenBy(lines: readonly OpenLine[], combos: ReadonlyMap<string, readonly ComboItem[]>): Map<string, number> {
  const taken = new Map<string, number>();
  const add = (id: string, quantity: number, units: number) => taken.set(id, (taken.get(id) ?? 0) + (stockQuantity(quantity, units) ?? 0));
  for (const { productId, quantity, units } of lines) {
    const parts = combos.get(productId ?? "");
    if (parts) for (const part of parts) add(part.productId, quantity, part.quantity);
    else if (productId) add(productId, quantity, units);
  }
  return taken;
}

/** The open sales. Each change shows at once and is written to disk right after. */
export function useOpenSales() {
  const { store, business, notify, can } = useApp();
  const [state, setState] = useState<{ sales: OpenSale[]; activeId: string; book: PriceBook } | null>(null);
  const [failed, setFailed] = useState(false);
  // Quick taps read the newest sales from here, not from the last drawing.
  const latest = useRef(state);

  const put = useCallback((sales: OpenSale[], activeId: string, book = latest.current?.book ?? NO_SPECIALS) => {
    const moved = latest.current?.activeId !== activeId;
    latest.current = { sales, activeId, book };
    setState(latest.current);
    if (moved) store.setPreference("active_sale", activeId).catch(console.error);
  }, [store]);

  /** The same rules that charge it, so the screen never says anything else. */
  const priceOf = useCallback(({ lines, priceListId }: Pick<OpenSale, "lines" | "priceListId">, book = latest.current?.book ?? NO_SPECIALS): PricedSale =>
    priceSale(lines, business.pricesIncludeTax, book, priceListId, new Date()), [business.pricesIncludeTax]);

  const load = useCallback(async () => {
    try {
      const [saved, activeId, book] = await Promise.all([store.sales.listOpen(), store.getPreference("active_sale"), store.prices.book()]);
      // A price that changed meanwhile ends the discount, which was for another total.
      const stale = (sale: OpenSale) => sale.discount !== null && sale.discount.gross !== priceOf(sale, book).total;
      if (saved.some(stale)) notify("discount_removed");
      const sales = saved.length ? saved.map((sale) => (stale(sale) ? { ...sale, discount: null } : sale)) : [newSale([])];
      put(sales, (sales.find((sale) => sale.id === activeId) ?? sales[0]!).id, book);
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, put, priceOf, notify]);
  useEffect(() => void load(), [load]);

  const active = state?.sales.find((sale) => sale.id === state.activeId) ?? null;

  /**
   * Puts a changed sale on screen. Whoever can give discounts keeps the one it had. For the rest an owner approved it for one total only.
   * Says what is left to write to the disk.
   */
  const show = useCallback((next: OpenSale, gross = priceOf(next).total) => {
    const now = latest.current!;
    const old = next.discount;
    const discount = old && old.gross === gross ? old : old && can("discount") && isDiscountValid(old, gross) ? { ...old, gross } : null;
    const sale = { ...next, discount };
    put(now.sales.map((one) => (one.id === sale.id ? sale : one)), now.activeId);
    if (old && !discount) notify("discount_removed");
    return { sale, saveDiscount: () => discount && discount !== old && store.sales.setDiscount(sale.id, discount, gross), isSame: discount === old };
  }, [store, priceOf, put, notify, can]);

  const change = useCallback((edit: (lines: OpenLine[]) => OpenLine[]): OpenLine[] | null => {
    const now = latest.current;
    const sale = now?.sales.find((s) => s.id === now.activeId);
    if (!now || !sale) return null;
    const included = business.pricesIncludeTax;
    const next = { ...sale, lines: edit(sale.lines) };
    const priced = priceOf(next);
    const whole = (one: PricedSale) => one.lines.reduce((sum, line) => sum + line.total, 0);
    // Taking things out is always allowed, even from a sale that is too big.
    const grows = next.lines.length > sale.lines.length || whole(priced) > whole(priceOf(sale));
    if (grows && !isPricedSaleValid(next.lines, priced, included)) {
      notify("sale_too_big", true);
      return null;
    }
    const { sale: shown, saveDiscount } = show(next, priced.total);
    // Both are sent now, one after the other, so quick taps keep their order.
    Promise.all([store.sales.saveOpen(shown), saveDiscount()])
      .catch((error: unknown) => { console.error(error); notify("error_save_open", true); });
    return next.lines;
  }, [store, business.pricesIncludeTax, priceOf, show, notify]);

  /** Null takes it off. */
  const setDiscount = useCallback(async (id: string, discount: Discount | null) => {
    await (discount ? store.sales.setDiscount(id, discount, discount.gross) : store.sales.removeDiscount(id));
    const now = latest.current;
    if (now) put(now.sales.map((sale) => (sale.id === id ? { ...sale, discount } : sale)), now.activeId);
  }, [store, put]);

  /** After other prices came in, a discount for the old total may not count any more. */
  const reprice = useCallback(async (id: string, edit: (sale: OpenSale) => OpenSale) => {
    const sale = latest.current?.sales.find((one) => one.id === id);
    if (!sale) return;
    const { sale: shown, saveDiscount, isSame } = show(edit(sale));
    if (!isSame) await Promise.all([store.sales.saveOpen(shown), saveDiscount()]);
  }, [store, show]);

  /** An empty sale can already belong to somebody. The customer may bring a list of prices. */
  const setInfo = useCallback(async (id: string, customer: SaleCustomer | null, note: string) => {
    const sale = latest.current?.sales.find((one) => one.id === id);
    if (!sale) return;
    const priceListId = await store.sales.setInfo({ id, slot: sale.slot, customer, note });
    await reprice(id, (one) => ({ ...one, customer, note: cleanNote(note), priceListId, points: one.customer?.id === customer?.id ? one.points : 0 }));
  }, [store, reprice]);

  /** Zero uses none. */
  const setPoints = useCallback(async (id: string, points: number) => {
    await store.sales.setPoints(id, points);
    const now = latest.current;
    if (now) put(now.sales.map((sale) => (sale.id === id ? { ...sale, points } : sale)), now.activeId);
  }, [store, put]);

  const setPriceList = useCallback(async (id: string, priceListId: string | null) => {
    const sale = latest.current?.sales.find((one) => one.id === id);
    if (!sale) return;
    await store.sales.setPriceList({ id, slot: sale.slot }, priceListId);
    await reprice(id, (one) => ({ ...one, priceListId }));
  }, [store, reprice]);

  const addProduct = useCallback((product: Product, tax: Tax | undefined, presentation: Presentation | null) => change((lines) => {
    const isSame = (line: OpenLine) => line.productId === product.id && line.presentationId === (presentation?.id ?? null);
    if (lines.some(isSame)) {
      return lines.map((line) => (isSame(line) ? { ...line, quantity: Math.min(MAX_QUANTITY, line.quantity + QUANTITY_SCALE) } : line));
    }
    return [...lines, {
      id: crypto.randomUUID(), productId: product.id, name: product.name, price: presentation?.price ?? product.price, cost: product.cost || null,
      presentationId: presentation?.id ?? null, presentationName: presentation?.name ?? null, categoryId: product.categoryId, units: presentation?.units ?? QUANTITY_SCALE, unit: product.unit,
      taxId: tax?.id ?? null, taxName: tax?.name ?? null, taxRate: tax?.rate ?? 0, quantity: QUANTITY_SCALE,
    }];
  }), [change]);

  const addFree = useCallback((name: string, price: number, tax: Tax | undefined) => change((lines) => [...lines, {
    id: crypto.randomUUID(), productId: null, name, price, cost: null, presentationId: null, presentationName: null, categoryId: null, units: QUANTITY_SCALE, unit: "unit",
    taxId: tax?.id ?? null, taxName: tax?.name ?? null, taxRate: tax?.rate ?? 0, quantity: QUANTITY_SCALE,
  }]), [change]);

  /** Zero removes the line. */
  const setQuantity = useCallback((lineId: string, quantity: number) => change((lines) => (quantity > 0
    ? lines.map((line) => (line.id === lineId ? { ...line, quantity: Math.min(MAX_QUANTITY, quantity) } : line))
    : lines.filter((line) => line.id !== lineId))), [change]);

  const pick = useCallback((id: string) => { if (latest.current) put(latest.current.sales, id); }, [put]);

  /** Goes to an empty sale, making one only when there is none. */
  const start = useCallback(() => {
    const sales = latest.current?.sales ?? [];
    const sale = sales.find((s) => !s.lines.length && !s.customer && !s.note && !s.priceListId) ?? newSale(sales);
    put(sales.includes(sale) ? sales : [...sales, sale].sort((a, b) => a.slot - b.slot), sale.id);
  }, [put]);

  /** Takes a finished or discarded sale off the screen. */
  const drop = useCallback((id: string) => {
    const sales = (latest.current?.sales ?? []).filter((sale) => sale.id !== id);
    if (!sales.length) sales.push(newSale([]));
    put(sales, sales[0]!.id);
  }, [put]);

  return { sales: state?.sales ?? null, book: state?.book ?? NO_SPECIALS, active, failed, load, priceOf, setPriceList, addProduct, addFree, setQuantity, setDiscount, setInfo, setPoints, pick, start, drop };
}
