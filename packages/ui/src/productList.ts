import { useCallback, useEffect, useRef, useState } from "react";
import type { Product } from "@cruzventa/core";
import { useApp } from "./context.tsx";

const PAGE = 60;

/** Search, category filter and endless scrolling, shared by the catalog and the sale screen. */
export function useProductList({ grouped = false, stocked = false }: { grouped?: boolean; stocked?: boolean } = {}) {
  const { store, notify } = useApp();
  const [text, setText] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [list, setList] = useState<{ items: Product[]; total: number; any: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const shown = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  // Kept as state, because the list may be drawn long after the products arrive.
  const [end, setEnd] = useState<HTMLDivElement | null>(null);

  /** Reads the list again, keeping as many products as were on screen. */
  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const [items, total, any] = await Promise.all([
        store.listProducts({ text, categoryId, grouped, stocked, limit: Math.max(PAGE, shown.current) }), store.countProducts({ text, categoryId, grouped, stocked }), store.countProducts({ stocked }),
      ]);
      // An older, slower search must not replace a newer one.
      if (mine === request.current) { setList({ items, total, any: any > 0 }); setFailed(false); }
    } catch (error) {
      console.error(error);
      if (mine === request.current) setFailed(true);
    }
  }, [store, text, categoryId, grouped, stocked]);
  useEffect(() => void load(), [load]);
  useEffect(() => { shown.current = list?.items.length ?? 0; }, [list]);

  const loadMore = useCallback(async () => {
    const mine = request.current;
    const offset = shown.current;
    try {
      const next = await store.listProducts({ text, categoryId, grouped, stocked, limit: PAGE, offset });
      if (mine !== request.current) return;
      setList((old) => (old && old.items.length === offset ? { ...old, items: [...old.items, ...next] } : old));
    } catch (error) {
      console.error(error);
      notify("error_load", true);
    }
  }, [store, text, categoryId, grouped, stocked, notify]);

  const hasMore = list !== null && list.items.length < list.total;
  useEffect(() => {
    if (!hasMore || !end) return;
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some((entry) => entry.isIntersecting)) void loadMore(); },
      { root: scroller.current, rootMargin: "400px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [hasMore, list, loadMore, end]);

  function filter(change: () => void) {
    shown.current = 0;
    change();
    scroller.current?.scrollTo(0, 0);
  }
  return {
    text, categoryId, list, failed, load, scroller, end: setEnd,
    search: (value: string) => filter(() => setText(value)),
    pickCategory: (id: string | null) => filter(() => setCategoryId(id)),
  };
}
