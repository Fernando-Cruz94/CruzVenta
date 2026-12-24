import { useCallback, useEffect, useRef, useState } from "react";
import { isSaleValid, saleAmounts, MAX_QUANTITY, QUANTITY_SCALE, type Product, type Tax } from "@cruzventa/core";
import type { OpenLine, OpenSale } from "@cruzventa/db";
import { useApp } from "../context.tsx";

const newSale = (others: OpenSale[]): OpenSale => {
  let slot = 1;
  while (others.some((sale) => sale.slot === slot)) slot++;
  return { id: crypto.randomUUID(), slot, lines: [] };
};

/** The open sales. Each change shows at once and is written to disk right after. */
export function useOpenSales() {
  const { store, business, notify } = useApp();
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
      const sales = saved.length ? saved : [newSale([])];
      put(sales, (sales.find((sale) => sale.id === activeId) ?? sales[0]!).id);
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [store, put]);
  useEffect(() => void load(), [load]);

  const active = state?.sales.find((sale) => sale.id === state.activeId) ?? null;

  const change = useCallback((edit: (lines: OpenLine[]) => OpenLine[]): boolean => {
    const now = latest.current;
    const sale = now?.sales.find((s) => s.id === now.activeId);
    if (!now || !sale) return false;
    const next = { ...sale, lines: edit(sale.lines) };
    const included = business.pricesIncludeTax;
    // Taking things out is always allowed, even from a sale that is too big.
    const grows = saleAmounts(next.lines, included).total > saleAmounts(sale.lines, included).total;
    if (grows && !isSaleValid(next.lines, included)) {
      notify("sale_too_big", true);
      return false;
    }
    put(now.sales.map((s) => (s.id === next.id ? next : s)), next.id);
    store.sales.saveOpen(next).catch((error: unknown) => { console.error(error); notify("error_save_open", true); });
    return true;
  }, [store, business.pricesIncludeTax, put, notify]);

  const addProduct = useCallback((product: Product, tax: Tax | undefined) => change((lines) => {
    if (lines.some((line) => line.productId === product.id)) {
      return lines.map((line) => (line.productId === product.id ? { ...line, quantity: Math.min(MAX_QUANTITY, line.quantity + QUANTITY_SCALE) } : line));
    }
    return [...lines, {
      id: crypto.randomUUID(), productId: product.id, name: product.name, price: product.price, cost: product.cost || null,
      taxId: tax?.id ?? null, taxName: tax?.name ?? null, taxRate: tax?.rate ?? 0, quantity: QUANTITY_SCALE,
    }];
  }), [change]);

  const addFree = useCallback((name: string, price: number, tax: Tax | undefined) => change((lines) => [...lines, {
    id: crypto.randomUUID(), productId: null, name, price, cost: null,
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
    const sale = sales.find((s) => !s.lines.length) ?? newSale(sales);
    put(sales.includes(sale) ? sales : [...sales, sale].sort((a, b) => a.slot - b.slot), sale.id);
  }, [put]);

  /** Takes a finished or discarded sale off the screen. */
  const drop = useCallback((id: string) => {
    const sales = (latest.current?.sales ?? []).filter((sale) => sale.id !== id);
    if (!sales.length) sales.push(newSale([]));
    put(sales, sales[0]!.id);
  }, [put]);

  return { sales: state?.sales ?? null, active, failed, load, addProduct, addFree, setQuantity, pick, start, drop };
}
