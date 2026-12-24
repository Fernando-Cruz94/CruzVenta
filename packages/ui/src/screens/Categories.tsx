import { useState, type FormEvent } from "react";
import { CATEGORY_COLORS, checkCategory, type Category, type CategoryColor } from "@cruzventa/core";
import { Modal, Segments, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { issueKey, useSaving } from "../form.ts";

export function CategoryDialog({ category, used, onClose, onSaved }: {
  category: Category | null; used: CategoryColor[]; onClose(): void; onSaved(id: string): void;
}) {
  const { store, t } = useApp();
  const { saving, run } = useSaving();
  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState<CategoryColor>(
    category?.color ?? CATEGORY_COLORS.find((option) => !used.includes(option)) ?? CATEGORY_COLORS[0]);
  const [checked, setChecked] = useState(false);
  const issue = checked ? checkCategory({ name, color }).name : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    // The dialog can be opened from the product form: its save must not reach that form.
    event.stopPropagation();
    setChecked(true);
    if (Object.keys(checkCategory({ name, color })).length) return;
    void run(async () => onSaved(await store.saveCategory({ name, color }, category?.id)));
  }
  return (
    <Modal title={t(category ? "category_edit" : "category_new")} onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <TextField label={t("category_name")} maxLength={80} value={name} error={issue && t(issueKey(issue))} onText={setName} />
        <div data-color={color} className="category">{name.trim() || t("category_name")}</div>
        <Segments<CategoryColor> label={t("category_color")} value={color} onPick={setColor}
          options={CATEGORY_COLORS.map((value) => ({ value, label: t(`color_${value}`), color: value }))} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}

export function CategoriesDialog({ categories, onClose, onChange }: {
  categories: Category[]; onClose(): void; onChange(): Promise<void>;
}) {
  const { store, t, ask } = useApp();
  const { run } = useSaving();
  const [editing, setEditing] = useState<Category | "new" | null>(null);

  async function remove(category: Category) {
    if (!(await ask({ title: t("category_remove_title", { name: category.name }), body: t("category_remove_body"), yes: t("remove"), danger: true }))) return;
    await run(async () => { await store.deleteCategory(category.id); await onChange(); });
  }
  if (editing) {
    return (
      <CategoryDialog key={editing === "new" ? "new" : editing.id} category={editing === "new" ? null : editing}
        used={categories.map((c) => c.color)} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); void onChange(); }} />
    );
  }
  return (
    <Modal key="list" title={t("categories")} onClose={onClose}>
      {!categories.length && <p className="muted">{t("categories_empty")}</p>}
      <div>
        {categories.map((category) => (
          <div className="list-row" key={category.id}>
            <i className="swatch" data-color={category.color} />
            <span>{category.name}</span>
            <button type="button" className="button" aria-label={`${t("edit")}: ${category.name}`} onClick={() => setEditing(category)}>{t("edit")}</button>
            <button type="button" className="button danger" aria-label={`${t("remove")}: ${category.name}`} onClick={() => void remove(category)}>{t("remove")}</button>
          </div>
        ))}
      </div>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>{t("close")}</button>
        <button type="button" className="button primary" onClick={() => setEditing("new")}>{t("category_new")}</button>
      </div>
    </Modal>
  );
}
