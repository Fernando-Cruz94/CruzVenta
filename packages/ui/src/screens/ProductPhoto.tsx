import { useEffect, useState } from "react";
import type { CategoryColor, Product } from "@cruzventa/core";
import type { PhotoChange } from "@cruzventa/db";
import { useApp } from "../context.tsx";

const CACHE_SIZE = 200;
const cache = new Map<string, string>();

function remember(version: string, data: string) {
  cache.set(version, data);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
}

/** Shows the photo, or the first letter of the name over its category color. */
export function ProductPhoto({ product, override, color, name, size }: {
  product: Product | null; override?: PhotoChange; color: CategoryColor | undefined; name: string; size: "small" | "big" | "tile";
}) {
  const { store } = useApp();
  const version = product?.photoVersion ?? null;
  const [loaded, setLoaded] = useState<{ version: string; data: string } | null>(null);

  useEffect(() => {
    if (!product || !version || cache.has(version)) return;
    let current = true;
    store.getPhoto(product.id).then((data) => {
      if (!data) return;
      remember(version, data);
      if (current) setLoaded({ version, data });
    }, console.error);
    return () => { current = false; };
  }, [store, product, version]);

  const saved = version ? cache.get(version) ?? (loaded?.version === version ? loaded.data : null) : null;
  const data = override === undefined ? saved : override;
  return (
    <span className={`photo ${size === "tile" ? "tile-photo" : size}`} data-color={color} aria-hidden="true">
      {data ? <img src={data} alt="" /> : [...name.trim()][0]?.toUpperCase()}
    </span>
  );
}
