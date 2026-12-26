import { useEffect, useId, useRef, type ComponentProps, type ReactNode } from "react";
import type { CategoryColor } from "@cruzventa/core";
import { useBack } from "./context.tsx";

const ICONS = {
  products: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  sell: "M4 5h2l2 11h10l2-8H7M10 20h.01M17 20h.01",
  cash: "M4 10h16v10H4zM7 10V5h10v5M10 15h4",
  stock: "M4 13h7v7H4zM13 13h7v7h-7zM8.5 4h7v7h-7z",
  scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8v8M12 8v8M16 8v8",
  erase: "M9 6h11v12H9l-6-6zM12 10l4 4M16 10l-4 4",
  user: "M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 20c1-4 4-6 8-6s7 2 8 6",
  sales: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
};

export const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>
);

interface FieldProps {
  label: string;
  aside?: string;
  note?: string;
  error?: string | false;
}

interface ControlIds {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": boolean;
}

export function Field({ label, aside, note, error, children }: FieldProps & { children: (ids: ControlIds) => ReactNode }) {
  const id = useId();
  const message = error || note;
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}{aside && <small> ({aside})</small>}</label>
      {children({ id, "aria-describedby": message ? `${id}-note` : undefined, "aria-invalid": Boolean(error) })}
      {message && <span id={`${id}-note`} className={error ? "field-error" : "field-note"}>{message}</span>}
    </div>
  );
}

type TextFieldProps = FieldProps & Omit<ComponentProps<"input">, "onChange" | "value"> & { value: string; onText(text: string): void };

export const TextField = ({ label, aside, note, error, onText, ...input }: TextFieldProps) => (
  <Field label={label} aside={aside} note={note} error={error}>
    {(ids) => <input className="input" autoComplete="off" {...input} {...ids} onChange={(event) => onText(event.target.value)} />}
  </Field>
);

type SelectFieldProps = FieldProps & {
  value: string;
  onText(value: string): void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
};

export const SelectField = ({ label, aside, note, error, value, onText, options, disabled }: SelectFieldProps) => (
  <Field label={label} aside={aside} note={note} error={error}>
    {(ids) => (
      <select className="input" {...ids} value={value} disabled={disabled} onChange={(event) => onText(event.target.value)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    )}
  </Field>
);

export function Segments<T extends string>({ label, value, options, onPick }: {
  label: string; value: T; options: Array<{ value: T; label: string; color?: CategoryColor }>; onPick(value: T): void;
}) {
  const id = useId();
  return (
    <div className="field" role="group" aria-labelledby={id}>
      <span className="field-label" id={id}>{label}</span>
      <div className="segments">
        {options.map((option) => (
          <button key={option.value} type="button" className="button" aria-pressed={option.value === value} onClick={() => onPick(option.value)}>
            {option.color && <i className="swatch" data-color={option.color} />}{option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Modal({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useBack(true, onClose);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-start]")?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "wide" : undefined} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="stack">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
