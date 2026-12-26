import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { freeStock, crossValues, MAX_NAME, MAX_VARIANTS, readValues, variantLabel, variantName, type Product, type VariantGroup } from "@cruzventa/core";
import { Icon, Modal, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, useSaving } from "../form.ts";
import { useMoney } from "./ShiftDialogs.tsx";
import { useStockText } from "./StockDialogs.tsx";

/** Reads a group and its products. */
function useGroup(groupId: string, onGone: () => void) {
  const { store, notify } = useApp();
  const [data, setData] = useState<{ group: VariantGroup; products: Product[] } | null>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  const load = useCallback(async () => {
    try {
      const [group, products] = await Promise.all([store.variants.get(groupId), store.variants.list(groupId)]);
      if (!group || !products.length) return gone.current();
      setData({ group, products });
    } catch (error) {
      console.error(error);
      notify("error_load", true);
      gone.current();
    }
  }, [store, groupId, notify]);
  useEffect(() => void load(), [load]);
  return { data, load };
}

/** Which size or color is being sold. */
export function VariantChoice({ groupId, priceAt, onClose, onPick }: {
  groupId: string; priceAt(product: Product): number; onClose(): void; onPick(product: Product): void;
}) {
  const { business, t, uses } = useApp();
  const money = useMoney();
  const stockText = useStockText();
  const { data } = useGroup(groupId, onClose);
  return data && (
    <Modal wide title={data.group.name} onClose={onClose}>
      <p className="muted">{t("variants_choose")}</p>
      <div className="choices two">
        {data.products.map((product) => (
          <button key={product.id} type="button" className="button" onClick={() => onPick(product)}>
            <span>{product.variant}{uses("stock") && product.stock !== null && <small className={freeStock(product)! > 0 ? "muted" : "loss"}>{stockText(freeStock(product)!, product.unit)}</small>}</span>
            <b>{money.show(priceAt(product), business.baseCurrency)}</b>
          </button>
        ))}
      </div>
      <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button></div>
    </Modal>
  );
}

function SmallForm({ title, saving, yes, onSubmit, onClose, children }: { title: string; saving: boolean; yes: string; onSubmit(): void; onClose(): void; children: ReactNode }) {
  const { t } = useApp();
  const form = useRef<HTMLFormElement>(null);
  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    onSubmit();
    focusFirstError(form.current);
  }
  return (
    <Modal title={title} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        {children}
        <div className="actions"><button type="button" className="button" onClick={onClose}>{t("cancel")}</button><button className="button primary" aria-disabled={saving}>{saving ? t("saving") : yes}</button></div>
      </form>
    </Modal>
  );
}

/** Turns a product into several: S, M and L of the same shirt. */
export function MakeVariantsDialog({ product, onClose, onMade }: { product: Product; onClose(): void; onMade(groupId: string): void }) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const [draft, setDraft] = useState({ firstName: t("variants_size"), first: "", secondName: t("variants_color"), second: "", own: "0" });
  const [checked, setChecked] = useState(false);
  const change = (values: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...values }));
  const [first, second] = [readValues(draft.first), readValues(draft.second)];
  const all = crossValues(first, second);
  const own = all[Number(draft.own)] ?? all[0];
  const isLong = all.some((one) => variantName(product.name, one).length > MAX_NAME);
  const problem = first.length === 0 ? t("variants_needed") : all.length > MAX_VARIANTS ? t("variants_many", { max: MAX_VARIANTS }) : isLong && t("variants_long");
  const isNamed = draft.firstName.trim() && (!second.length || draft.secondName.trim());

  function save() {
    setChecked(true);
    if (problem || !own || !isNamed) return;
    void run(async () => {
      const groupId = await store.variants.create(product.id, { firstName: draft.firstName, secondName: draft.secondName, first, second, own });
      notify("saved");
      onMade(groupId);
    });
  }
  return (
    <SmallForm title={t("variants_make")} saving={saving} yes={t("save")} onSubmit={save} onClose={onClose}>
      <p><strong>{product.name}</strong><br /><span className="muted">{t("variants_make_hint")}</span></p>
      <div className="pair">
        <TextField label={t("variants_what")} maxLength={30} value={draft.firstName} onText={(firstName) => change({ firstName })} error={checked && !draft.firstName.trim() && t("issue_required")} />
        <TextField label={t("variants_which")} data-start placeholder={t("variants_size_example")} value={draft.first} onText={(text) => change({ first: text, own: "0" })} error={checked && problem} />
      </div>
      <div className="pair">
        <TextField label={t("variants_what_else")} aside={t("optional")} maxLength={30} value={draft.secondName} onText={(secondName) => change({ secondName })} error={checked && !isNamed && Boolean(draft.firstName.trim()) && t("issue_required")} />
        <TextField label={t("variants_which")} aside={t("optional")} placeholder={t("variants_color_example")} value={draft.second} onText={(text) => change({ second: text, own: "0" })} />
      </div>
      <p className="field-note">{t("variants_commas")}</p>
      {all.length > 0 && !problem && (
        <>
          <SelectField label={t("variants_own")} note={t("variants_own_hint")} value={draft.own} onText={(value) => change({ own: value })} options={all.map((one, n) => ({ value: String(n), label: variantLabel(one) }))} />
          <p className="profit" aria-live="polite">{t("variants_result", { count: all.length })}</p>
        </>
      )}
    </SmallForm>
  );
}

/** All the sizes and colors of one product. */
export function GroupDialog({ groupId, onClose, onOpen, onChanged }: { groupId: string; onClose(): void; onOpen(product: Product): void; onChanged(): void }) {
  const { business, t, allow, go, uses } = useApp();
  const money = useMoney();
  const stockText = useStockText();
  const { data, load } = useGroup(groupId, onClose);
  const [dialog, setDialog] = useState<"add" | "all" | null>(null);
  const saved = () => { setDialog(null); void load(); onChanged(); };
  const start = (next: "add" | "all") => void allow("products").then((yes) => { if (yes) setDialog(next); });
  return data && (
    <>
      <Modal wide title={data.group.name} onClose={onClose}>
        <p className="muted">{t("variants_group_hint")}</p>
        <div className="panel flush">
          {data.products.map((product) => (
            <button type="button" key={product.id} className="sale-row" onClick={() => onOpen(product)}>
              <span><strong>{product.variant}</strong><small>{[product.code, uses("stock") && product.stock !== null && stockText(product.stock, product.unit)].filter(Boolean).join(" · ")}</small></span>
              <b>{money.show(product.price, business.baseCurrency)}</b>
            </button>
          ))}
        </div>
        <div className="cash-actions">
          <button type="button" className="button" onClick={() => start("add")}><Icon name="plus" />{t("variants_add")}</button>
          <button type="button" className="button" onClick={() => start("all")}>{t("variants_all")}</button>
          {uses("print") && <button type="button" className="button" onClick={() => go("print", `labels:${data.products.map((one) => one.id).join(",")}`)}>{t("labels_print")}</button>}
        </div>
        <div className="actions"><button type="button" className="button" onClick={onClose}>{t("close")}</button></div>
      </Modal>
      {dialog === "add" && <AddDialog {...data} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog === "all" && <AllDialog {...data} onClose={() => setDialog(null)} onSaved={saved} />}
    </>
  );
}

function AddDialog({ group, products, onClose, onSaved }: { group: VariantGroup; products: Product[]; onClose(): void; onSaved(): void }) {
  const { store, t, notify } = useApp();
  const { saving, run } = useSaving();
  const parts = (n: number) => [...new Set(products.map((one) => one.variant!.split(" · ")[n]).filter(Boolean))].join(", ");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState(group.secondName ? parts(1) : "");
  const [checked, setChecked] = useState(false);
  const values = [readValues(first), group.secondName ? readValues(second) : []] as const;
  const all = crossValues(...values);
  const problem = !values[0].length ? t("variants_needed") : products.length + all.length > MAX_VARIANTS ? t("variants_many", { max: MAX_VARIANTS }) : all.some((one) => variantName(group.name, one).length > MAX_NAME) && t("variants_long");
  function save() {
    setChecked(true);
    if (problem || (group.secondName && !values[1].length)) return;
    void run(async () => { notify((await store.variants.add(group.id, ...values)) ? "saved" : "variants_none_new"); onSaved(); });
  }
  return (
    <SmallForm title={t("variants_add")} saving={saving} yes={t("add")} onSubmit={save} onClose={onClose}>
      <p className="muted">{t("variants_add_hint")}</p>
      <TextField label={group.firstName} note={t("variants_there_are", { names: parts(0) })} data-start value={first} onText={setFirst} error={checked && problem} />
      {group.secondName && <TextField label={group.secondName} value={second} onText={setSecond} error={checked && !values[1].length && t("variants_needed")} />}
      <p className="field-note">{t("variants_commas")}</p>
    </SmallForm>
  );
}

/** The name and the price of all of them at once. */
function AllDialog({ group, products, onClose, onSaved }: { group: VariantGroup; products: Product[]; onClose(): void; onSaved(): void }) {
  const { store, business, t, notify } = useApp();
  const { saving, run } = useSaving();
  const money = useMoney();
  const base = business.baseCurrency;
  const [name, setName] = useState(group.name);
  const [text, setText] = useState("");
  const [checked, setChecked] = useState(false);
  const price = text.trim() ? money.read(text, base) : undefined;
  const longest = Math.max(...products.map((one) => one.variant!.length));
  const clean = name.trim();
  const isLong = clean.length + 3 + longest > MAX_NAME;
  const same = products.every((one) => one.price === products[0]!.price);
  function save() {
    setChecked(true);
    if (!clean || isLong || price === null) return;
    void run(async () => {
      if (clean !== group.name) await store.variants.rename(group.id, clean);
      if (price !== undefined) await store.setPrices(products.map((one) => ({ productId: one.id, presentationId: null, price })));
      notify("saved");
      onSaved();
    });
  }
  return (
    <SmallForm title={t("variants_all")} saving={saving} yes={t("save")} onSubmit={save} onClose={onClose}>
      <TextField label={t("product_name")} data-start maxLength={MAX_NAME} value={name} onText={setName} error={checked && (!clean ? t("issue_required") : isLong && t("variants_long"))} />
      <TextField label={t("variants_price")} aside={t("optional")} note={t("variants_price_hint")} inputMode="decimal" placeholder={same ? money.write(products[0]!.price, base) : ""} value={text} onText={setText}
        error={checked && price === null && t("issue_price_invalid", { example: money.example(base) })} />
    </SmallForm>
  );
}
