import { useEffect, useRef, useState, type FormEvent } from "react";
import { isPin, type Action, type User } from "@cruzventa/core";
import { StoreError, type Store } from "@cruzventa/db";
import { Icon, Modal, SelectField, TextField } from "../components.tsx";
import type { MessageKey, Translate } from "../i18n/index.ts";

const MAX_DIGITS = 6;

/** What went wrong with a PIN or a code, ready to show. */
export function pinProblem(error: unknown, t: Translate, wrong: MessageKey = "pin_wrong"): string {
  const reason = error instanceof StoreError ? error.reason : null;
  if (reason === "pin_wait") return t("pin_wait", { seconds: (error as StoreError).detail! });
  if (reason === "pin_wrong") return t(wrong);
  console.error(error);
  return t("error_load");
}

/** Big numbers for the finger. A keyboard works too. */
export function PinPad({ t, label, action, onPin }: { t: Translate; label: string; action: string; onPin(pin: string): Promise<void> }) {
  const [pin, setPin] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const write = (text: string) => { setPin(text.replace(/\D/g, "").slice(0, MAX_DIGITS)); setProblem(""); };

  async function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (running.current) return;
    if (!isPin(pin)) return setProblem(t("issue_pin_invalid"));
    running.current = true;
    setBusy(true);
    try {
      await onPin(pin);
    } catch (error) {
      setProblem(pinProblem(error, t));
      setPin("");
      input.current?.focus();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const press = (digit: string) => { setPin((old) => (old + digit).slice(0, MAX_DIGITS)); setProblem(""); };
  return (
    <form className="pin" onSubmit={(event) => void submit(event)} noValidate>
      {/* The numbers are on screen, so the keyboard of the tablet stays closed. */}
      <input ref={input} data-start autoFocus className="input" type="password" inputMode="none" autoComplete="off" aria-label={label} aria-invalid={Boolean(problem)} value={pin} onChange={(event) => write(event.target.value)} />
      <p className="field-error" role="alert">{problem}</p>
      {/* The cursor stays in the field, so the finger and the keyboard can be mixed. */}
      <div className="pin-keys" onMouseDown={(event) => event.preventDefault()}>
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => <button key={digit} type="button" className="button" onClick={() => press(digit)}>{digit}</button>)}
        <button type="button" className="button" aria-label={t("pin_erase")} onClick={() => write(pin.slice(0, -1))}><Icon name="erase" /></button>
        <button type="button" className="button" onClick={() => press("0")}>0</button>
        <button className="button primary" aria-disabled={busy}>{action}</button>
      </div>
    </form>
  );
}

/** An owner lets somebody else do one thing. */
export function ApprovalDialog({ store, t, action, onDone }: { store: Store; t: Translate; action: Action; onDone(allowed: boolean): void }) {
  return (
    <Modal title={t("approve_title")} onClose={() => onDone(false)}>
      <p>{t(`approve_${action}`)}</p>
      <PinPad t={t} label={t("pin_owner")} action={t("approve_yes")} onPin={async (pin) => { await store.access.approve(action, pin); onDone(true); }} />
      <div className="actions"><button type="button" className="button" onClick={() => onDone(false)}>{t("cancel")}</button></div>
    </Modal>
  );
}

/** Covers everything until somebody writes a PIN. */
export function LockScreen({ store, t, businessName, logo, last, onEnter }: {
  store: Store; t: Translate; businessName: string; logo: string | null; last: string | null; onEnter(user: User): void;
}) {
  const [users, setUsers] = useState<User[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<User | null>(null);
  const [forgot, setForgot] = useState(false);
  const load = () => {
    setFailed(false);
    store.access.users().then((found) => {
      setUsers(found);
      setPicked(found.find((user) => user.id === last) ?? (found.length === 1 ? found[0]! : null));
    }, (error: unknown) => { console.error(error); setFailed(true); });
  };
  useEffect(load, [store]);

  return (
    <main className="lock">
      <div className="stack lock-box">
        <div>{logo && <img className="logo" src={logo} alt="" />}<h1>{businessName}</h1><p className="muted">{t(picked ? "lock_pin" : "lock_who")}</p></div>
        {failed && <div className="empty"><p>{t("error_load")}</p><button type="button" className="button" onClick={load}>{t("retry")}</button></div>}
        {users && (
          <div className="lock-users">
            {users.map((user) => (
              <button key={user.id} type="button" className="button" aria-pressed={user.id === picked?.id} onClick={() => setPicked(user)}>{user.name}</button>
            ))}
          </div>
        )}
        {picked && <PinPad key={picked.id} t={t} label={t("pin_of", { name: picked.name })} action={t("enter")} onPin={async (pin) => onEnter(await store.access.enter(picked.id, pin))} />}
        {picked?.role === "owner" && <button type="button" className="button" onClick={() => setForgot(true)}>{t("pin_forgot")}</button>}
        {picked?.role === "cashier" && <p className="muted">{t("pin_forgot_cashier")}</p>}
      </div>
      {forgot && users && <RecoverDialog store={store} t={t} owners={users.filter((user) => user.role === "owner")} first={picked!.id} onClose={() => setForgot(false)} onDone={() => onEnter(store.access.user!)} />}
    </main>
  );
}

function RecoverDialog({ store, t, owners, first, onClose, onDone }: {
  store: Store; t: Translate; owners: User[]; first: string; onClose(): void; onDone(): void;
}) {
  const [ownerId, setOwnerId] = useState(first);
  const [code, setCode] = useState("");
  const [pin, setPin] = useState({ pin: "", again: "" });
  const [checked, setChecked] = useState(false);
  const [problem, setProblem] = useState("");
  const [next, setNext] = useState<string | null>(null);
  const running = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!code.trim() || pinIssue(pin) || running.current) return;
    running.current = true;
    try {
      setNext(await store.access.recover(code, ownerId, pin.pin));
    } catch (error) {
      setProblem(pinProblem(error, t, "code_wrong"));
    } finally {
      running.current = false;
    }
  }
  if (next) return <CodeDialog t={t} code={next} onDone={onDone} />;
  return (
    <Modal title={t("pin_forgot")} onClose={onClose}>
      <form className="stack" onSubmit={(event) => void submit(event)} noValidate>
        <p>{t("recover_body")}</p>
        {owners.length > 1 && <SelectField label={t("user_name")} value={ownerId} onText={setOwnerId} options={owners.map((user) => ({ value: user.id, label: user.name }))} />}
        <TextField label={t("code")} data-start autoCapitalize="characters" spellCheck={false} value={code} onText={(text) => { setCode(text); setProblem(""); }} error={problem || (checked && !code.trim() && t("code_wrong"))} />
        <NewPin t={t} value={pin} checked={checked} onChange={setPin} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary">{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}

export interface PinTexts { pin: string; again: string }
export const pinIssue = ({ pin, again }: PinTexts): MessageKey | null => (!isPin(pin) ? "issue_pin_invalid" : pin !== again ? "issue_pin_different" : null);

/** A PIN is written twice, because nobody can see it. */
export function NewPin({ t, value, checked, optional, onChange }: {
  t: Translate; value: PinTexts; checked: boolean; optional?: boolean; onChange(value: PinTexts): void;
}) {
  const issue = checked && !(optional && !value.pin && !value.again) ? pinIssue(value) : null;
  const props = { type: "password", inputMode: "numeric", maxLength: MAX_DIGITS, autoComplete: "new-password" } as const;
  return (
    <div className="pair">
      <TextField {...props} label={t("pin_new")} aside={optional ? t("optional") : undefined} note={t(optional ? "pin_keep_hint" : "pin_hint")} value={value.pin} onText={(pin) => onChange({ ...value, pin })}
        error={issue === "issue_pin_invalid" && t(issue)} />
      <TextField {...props} label={t("pin_again")} value={value.again} onText={(again) => onChange({ ...value, again })} error={issue === "issue_pin_different" && t(issue)} />
    </div>
  );
}

/** The only time the code is seen. */
export function CodeDialog({ t, code, onDone }: { t: Translate; code: string; onDone(): void }) {
  const [written, setWritten] = useState(false);
  const done = () => { if (written) onDone(); };
  return (
    <Modal title={t("code_title")} onClose={done}>
      <p>{t("code_body")}</p>
      <p className="amount-box"><b className="code">{code}</b></p>
      <label className="check"><input type="checkbox" checked={written} onChange={(event) => setWritten(event.target.checked)} /><span>{t("code_written")}</span></label>
      <div className="actions"><button type="button" className="button primary" aria-disabled={!written} onClick={done}>{t("done")}</button></div>
    </Modal>
  );
}
