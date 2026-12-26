import { useCallback, useEffect, useRef, useState } from "react";
import { cleanNote, isDiscountValid, isSaleValid, saleAmounts, MAX_QUANTITY, QUANTITY_SCALE, stockQuantity, type Discount, type Presentation, type Product, type Tax } from "@cruzventa/core";
import type { OpenLine, OpenSale, SaleCustomer } from "@cruzventa/db";
import { useApp } from "../context.tsx";

const newSale = (others: OpenSale[]): OpenSale => {
  let slot = 1;
  while (others.some((sale) => sale.slot === slot)) slot++;
  return { id: crypto.randomUUID(), slot, lines: [], discount: null, customer: null, note: "" };
};

/** How much of a product a sale takes out, in all its presentations. */
export const takenBy = (lines: readonly OpenLine[], productId: string): number =>
  lines.reduce((sum, line) => (line.productId === productId ? sum + (stockQuantity(line.quantity, line.units) ?? 0) : sum), 0);

/** The open sales. Each change shows at once and is written to disk right after. */
export function useOpenSales() {
  const { store, business, notify, can } = useApp();
  const [state, setState] = useState<{ sales: OpenSale[]; activeId: string } | null>(null);
  const [failed, setFailed] = useState(false);
  // Quick taps read the newest sales from here, not from the last drawing.
  const latest = useRef(state);

  const put = useCallback((sales: OpenSale[], activeId: string) => {
    const moved = latest.current?.activeId !== activeId;
    latest.current = { sales, activeId };
    setState(latest.current);
    if (moved) store.setPreference("active_sale", activeId).catch(console.error);
  }, [store]);

  const load = useCallback(async () => {
    try {
      const [saved, activeId] = await Promise.all([store.sales.listOpen(), store.getPreference("active_sale")]);
      // A price that changed meanwhile ends the discount, which was for another total.
      const stale = (sale: OpenSale) => sale.discount !== null && sale.discount.gross !== saleAmounts(sale.lines, business.pricesIncludeTax).total;
      if (saved.some(stale)) notify("discount_removed");
      const sales = saved.length ? saved.map((sale) => (stale(sale) ? { ...sale, discount: null } : sale)) : [newSale([])];
      put(sales, (sales.find((sale) => sale.id === activeId) ?? sales[0]!).id);
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, put, business.pricesIncludeTax, notify]);
  useEffect(() => void load(), [load]);

  const active = state?.sales.find((sale) => sale.id === state.activeId) ?? null;

  const change = useCallback((edit: (lines: OpenLine[]) => OpenLine[]): OpenLine[] | null => {
    const now = latest.current;
    const sale = now?.sales.find((s) => s.id === now.activeId);
    if (!now || !sale) return null;
    const included = business.pricesIncludeTax;
    const lines = edit(sale.lines);
    // Whoever can give discounts keeps it while the sale grows. For the rest an owner approved it for one total only.
    const gross = saleAmounts(lines, included).total;
    const old = sale.discount;
    const discount = old && old.gross === gross ? old : old && can("discount") && isDiscountValid(old, gross) ? { ...old, gross } : null;
    const next = { ...sale, lines, discount };
    // Taking things out is always allowed, even from a sale that is too big.
    const grows = saleAmounts(next.lines, included).total > saleAmounts(sale.lines, included).total;
    if (grows && !isSaleValid(next.lines, included)) {
      notify("sale_too_big", true);
      return null;
    }
    put(now.sales.map((s) => (s.id === next.id ? next : s)), next.id);
    if (old && !discount) notify("discount_removed");
    // Both are sent now, one after the other, so quick taps keep their order.
    Promise.all([store.sales.saveOpen(next), discount && discount !== old && store.sales.setDiscount(next.id, discount, gross)])
      .catch((error: unknown) => { console.error(error); notify("error_save_open", true); });
    return next.lines;
  }, [store, business.pricesIncludeTax, put, notify, can]);

  /** Null takes it off. */
  const setDiscount = useCallback(async (id: string, discount: Discount | null) => {
    await (discount ? store.sales.setDiscount(id, discount, discount.gross) : store.sales.removeDiscount(id));
    const now = latest.current;
    if (now) put(now.sales.map((sale) => (sale.id === id ? { ...sale, discount } : sale)), now.activeId);
  }, [store, put]);

  /** An empty sale can already belong to somebody. */
  const setInfo = useCallback(async (id: string, customer: SaleCustomer | null, note: string) => {
    const sale = latest.current?.sales.find((one) => one.id === id);
    if (!sale) return;
    await store.sales.setInfo({ id, slot: sale.slot, customer, note });
    const now = latest.current;
    if (now) put(now.sales.map((one) => (one.id === id ? { ...one, customer, note: cleanNote(note) } : one)), now.activeId);
  }, [store, put]);

  const addProduct = useCallback((product: Product, tax: Tax | undefined, presentation: Presentation | null) => change((lines) => {
    const isSame = (line: OpenLine) => line.productId === product.id && line.presentationId === (presentation?.id ?? null);
    if (lines.some(isSame)) {
      return lines.map((line) => (isSame(line) ? { ...line, quantity: Math.min(MAX_QUANTITY, line.quantity + QUANTITY_SCALE) } : line));
    }
    return [...lines, {
      id: crypto.randomUUID(), productId: product.id, name: product.name, price: presentation?.price ?? product.price, cost: product.cost || null,
      presentationId: presentation?.id ?? null, presentationName: presentation?.name ?? null, units: presentation?.units ?? QUANTITY_SCALE, unit: product.unit,
      taxId: tax?.id ?? null, taxName: tax?.name ?? null, taxRate: tax?.rate ?? 0, quantity: QUANTITY_SCALE,
    }];
  }), [change]);

  const addFree = useCallback((name: string, price: number, tax: Tax | undefined) => change((lines) => [...lines, {
    id: crypto.randomUUID(), productId: null, name, price, cost: null, presentationId: null, presentationName: null, units: QUANTITY_SCALE, unit: "unit",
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
    const sale = sales.find((s) => !s.lines.length && !s.customer && !s.note) ?? newSale(sales);
    put(sales.includes(sale) ? sales : [...sales, sale].sort((a, b) => a.slot - b.slot), sale.id);
  }, [put]);

  /** Takes a finished or discarded sale off the screen. */
  const drop = useCallback((id: string) => {
    const sales = (latest.current?.sales ?? []).filter((sale) => sale.id !== id);
    if (!sales.length) sales.push(newSale([]));
    put(sales, sales[0]!.id);
  }, [put]);

  return { sales: state?.sales ?? null, active, failed, load, addProduct, addFree, setQuantity, setDiscount, setInfo, pick, start, drop };
}
