import type { ReactNode } from "react";
import type { Category } from "@cruzventa/core";
import { useApp } from "../context.tsx";

export function CategoryBar({ categories, value, onPick, children }: {
  categories: Category[]; value: string | null; onPick(id: string | null): void; children?: ReactNode;
}) {
  const { t } = useApp();
  if (!categories.length && !children) return null;
  return (
    <div className="categories">
      {categories.length > 0 && (
        <button type="button" className="category" data-color="slate" aria-pressed={value === null} onClick={() => onPick(null)}>{t("category_all")}</button>
      )}
      {categories.map((category) => (
        <button key={category.id} type="button" className="category" data-color={category.color} aria-pressed={value === category.id}
          onClick={() => onPick(category.id)}>{category.name}</button>
      ))}
      {children}
    </div>
  );
}
