import { useEffect, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Customer } from "@cruzventa/core";
import type { SaleCustomer } from "@cruzventa/db";
import { Icon, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { CustomerDialog } from "./CustomerDialogs.tsx";

const FOUND = 6;

/** Finds a customer by name or phone, or writes a new one down. */
export function CustomerPicker({ customer, required, error, onPick }: { customer: SaleCustomer | null; required?: boolean; error?: string | false; onPick(customer: SaleCustomer | null): void }) {
  const { store, t, notify } = useApp();
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ text: string; items: Customer[] } | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    let current = true;
    store.customers.list({ text, limit: FOUND }).then((items) => { if (current) setFound({ text, items }); }, (error: unknown) => { console.error(error); notify("error_load", true); });
    return () => { current = false; };
  }, [store, text, notify]);
  const pick = (one: SaleCustomer) => { onPick({ id: one.id, name: one.name }); setText(""); };
  function onEnter(event: KeyboardEvent) {
    if (event.key !== "Enter" || !text.trim()) return;
    event.preventDefault();
    // Only what is already on screen for what was typed.
    if (found?.text === text && found.items.length === 1) pick(found.items[0]!);
  }
  if (customer) {
    return (
      <div className="field">
        <span className="field-label">{t("customer")}</span>
        <div className="list-row"><span><strong>{customer.name}</strong></span>
          <button type="button" className="button icon-only" aria-label={t("customer_take_off", { name: customer.name })} onClick={() => onPick(null)}><Icon name="close" /></button></div>
      </div>
    );
  }
  return (
    <>
      <TextField label={t("customer")} aside={required ? undefined : t("optional")} type="search" placeholder={t("customer_search")} value={text} onText={setText} onKeyDown={onEnter} error={error} />
      {found && found.items.length > 0 && (
        <div className="choices">
          {found.items.map((one) => <button type="button" key={one.id} className="button" onClick={() => pick(one)}><span>{one.name}</span><small className="muted">{one.phone}</small></button>)}
        </div>
      )}
      {found && !found.items.length && text.trim() && <p className="muted">{t("customers_not_found")}</p>}
      <button type="button" className="button" onClick={() => setCreating(true)}><Icon name="plus" />{t("customer_new")}</button>
      {creating && createPortal(
        // Outside of the form this is in: a form inside another one is not valid, and saving the customer must not save the rest.
        <div onSubmit={(event) => event.stopPropagation()}>
          <CustomerDialog customer={null} start={text.trim()} onClose={() => setCreating(false)} onSaved={(saved) => { pick(saved); setCreating(false); }} />
        </div>, document.body)}
    </>
  );
}
