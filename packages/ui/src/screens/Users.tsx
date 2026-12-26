import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { checkUser, LOCK_MINUTES, PERMISSIONS, ROLES, type Permission, type Role, type User } from "@cruzventa/core";
import { StoreError } from "@cruzventa/db";
import { Modal, Segments, SelectField, TextField } from "../components.tsx";
import { useApp } from "../context.tsx";
import { focusFirstError, issueKey, useSaving } from "../form.ts";
import { ActivityLog } from "./ActivityLog.tsx";
import { CodeDialog, NewPin, pinIssue } from "./Pin.tsx";

type Dialog = { kind: "enable" } | { kind: "user"; user: User | null } | { kind: "code"; code: string } | { kind: "log" };

/** The people of the shop, the PIN and the log. Only for owners. */
export function UsersPanel() {
  const { store, pinOn, user: me, refreshAccess, t, ask, notify } = useApp();
  const { saving, run } = useSaving();
  const [users, setUsers] = useState<User[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const load = useCallback(() => store.access.users().then(setUsers, (error: unknown) => { console.error(error); notify("error_load", true); }), [store, notify]);
  useEffect(() => void load(), [load, pinOn]);
  const close = () => setDialog(null);
  const changed = () => { refreshAccess(); void load(); };

  async function turnOff() {
    if (!(await ask({ title: t("pin_off_title"), body: t("pin_off_body"), yes: t("pin_off"), danger: true }))) return;
    await run(async () => { await store.access.disable(); refreshAccess(); });
  }
  return (
    <section className="panel stack">
      <h2>{t("users")}</h2>
      {!pinOn && (
        <>
          <p>{t("users_off")}</p>
          <div className="actions start">
            <button type="button" className="button primary" onClick={() => setDialog({ kind: "enable" })}>{t("pin_on")}</button>
            <button type="button" className="button" onClick={() => setDialog({ kind: "log" })}>{t("activity")}</button>
          </div>
        </>
      )}
      {pinOn && (
        <>
          <div>
            {users.map((user) => (
              <div className="list-row" key={user.id}>
                <span>{user.name}<br /><small className="muted">{t(`role_${user.role}`)}{user.id === me?.id && ` · ${t("user_you")}`}</small></span>
                <button type="button" className="button" aria-label={`${t("edit")}: ${user.name}`} onClick={() => setDialog({ kind: "user", user })}>{t("edit")}</button>
              </div>
            ))}
          </div>
          <SelectField label={t("lock_after")} value={String(store.access.lockMinutes)} options={LOCK_MINUTES.map((minutes) => ({ value: String(minutes), label: minutes ? t(minutes === 1 ? "lock_minute" : "lock_minutes", { minutes }) : t("lock_never") }))}
            onText={(value) => void run(async () => { await store.access.setLockMinutes(Number(value)); refreshAccess(); notify("saved"); })} />
          <div className="actions start">
            <button type="button" className="button primary" onClick={() => setDialog({ kind: "user", user: null })}>{t("user_new")}</button>
            <button type="button" className="button" onClick={() => setDialog({ kind: "log" })}>{t("activity")}</button>
            <button type="button" className="button" aria-disabled={saving} onClick={() => void run(async () => setDialog({ kind: "code", code: await store.access.renewCode() }))}>{t("code_new")}</button>
            <button type="button" className="button danger" onClick={() => void turnOff()}>{t("pin_off")}</button>
          </div>
        </>
      )}
      {dialog?.kind === "enable" && <EnableDialog known={users.find((one) => one.role === "owner")?.name ?? ""} onClose={close} onDone={(code) => setDialog({ kind: "code", code })} />}
      {dialog?.kind === "code" && <CodeDialog t={t} code={dialog.code} onDone={() => { close(); changed(); }} />}
      {dialog?.kind === "user" && <UserDialog user={dialog.user} onClose={close} onSaved={() => { close(); changed(); }} />}
      {dialog?.kind === "log" && <ActivityLog users={users} onClose={close} />}
    </section>
  );
}

const nameTaken = (error: unknown) => error instanceof StoreError && error.reason === "name_taken";

function EnableDialog({ known, onClose, onDone }: {
  /** The owner from the last time the PIN was on. */
  known: string; onClose(): void; onDone(code: string): void;
}) {
  const { store, t } = useApp();
  const { saving, run } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(known);
  const [pin, setPin] = useState({ pin: "", again: "" });
  const [checked, setChecked] = useState(false);
  const [taken, setTaken] = useState(false);
  const issues = checkUser({ name, role: "owner", permissions: [], pin: pin.pin }, true);

  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (issues.name || pinIssue(pin)) return focusFirstError(form.current);
    void run(async () => {
      try { onDone(await store.access.enable(name, pin.pin)); } catch (error) { if (!nameTaken(error)) throw error; setTaken(true); }
    });
  }
  return (
    <Modal title={t("pin_on")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <p>{t("pin_on_body")}</p>
        <TextField label={t("user_name")} data-start maxLength={40} value={name} onText={(text) => { setName(text); setTaken(false); }} error={taken ? t("issue_name_taken") : checked && issues.name && t(issueKey(issues.name))} />
        <NewPin t={t} value={pin} checked={checked} onChange={setPin} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "pin_on")}</button>
        </div>
      </form>
    </Modal>
  );
}

function UserDialog({ user, onClose, onSaved }: { user: User | null; onClose(): void; onSaved(): void }) {
  const { store, user: me, t, ask, notify } = useApp();
  const { saving, run } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(user?.name ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "cashier");
  const [permissions, setPermissions] = useState<Permission[]>(user?.permissions ?? []);
  const [pin, setPin] = useState({ pin: "", again: "" });
  const [checked, setChecked] = useState(false);
  const [taken, setTaken] = useState(false);
  const keepsPin = user !== null && !pin.pin && !pin.again;
  const input = { name, role, permissions, pin: keepsPin ? null : pin.pin };
  const issues = checkUser(input, !user);

  /** The last owner stays: without one nobody could change anything. */
  async function save(work: () => Promise<unknown>) {
    await run(async () => {
      try {
        await work();
      } catch (error) {
        if (nameTaken(error)) return setTaken(true);
        if (error instanceof StoreError && error.reason === "last_owner") return notify("last_owner", true);
        throw error;
      }
      notify("saved");
      onSaved();
    });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (issues.name || (!keepsPin && pinIssue(pin))) return focusFirstError(form.current);
    void save(() => store.access.saveUser(input, user?.id));
  }
  async function remove() {
    if (await ask({ title: t("user_remove_title", { name: user!.name }), body: t("user_remove_body"), yes: t("remove"), danger: true })) await save(() => store.access.removeUser(user!.id));
  }
  return (
    <Modal title={t(user ? "user_edit" : "user_new")} onClose={() => { if (!saving) onClose(); }}>
      <form className="stack" onSubmit={submit} noValidate ref={form}>
        <TextField label={t("user_name")} data-start maxLength={40} value={name} onText={(text) => { setName(text); setTaken(false); }} error={taken ? t("issue_name_taken") : checked && issues.name && t(issueKey(issues.name))} />
        <Segments<Role> label={t("role")} value={role} onPick={setRole} options={ROLES.toReversed().map((value) => ({ value, label: t(`role_${value}`) }))} />
        {role === "owner" && <p className="muted">{t("role_owner_hint")}</p>}
        {role === "cashier" && (
          <fieldset className="field">
            <legend className="field-label">{t("permissions")}</legend>
            <p className="field-note">{t("permissions_hint")}</p>
            {PERMISSIONS.map((permission) => (
              <label className="check" key={permission}>
                <input type="checkbox" checked={permissions.includes(permission)}
                  onChange={(event) => setPermissions(event.target.checked ? [...permissions, permission] : permissions.filter((one) => one !== permission))} />
                <span>{t(`permission_${permission}`)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <NewPin t={t} value={pin} checked={checked} optional={user !== null} onChange={setPin} />
        <div className="actions">
          {user && user.id !== me?.id && <button type="button" className="button danger" onClick={() => void remove()}>{t("remove")}</button>}
          <button type="button" className="button" onClick={onClose}>{t("cancel")}</button>
          <button className="button primary" aria-disabled={saving}>{t(saving ? "saving" : "save")}</button>
        </div>
      </form>
    </Modal>
  );
}
