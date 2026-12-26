import { useRef } from "react";
import { BRAND_COLORS, MODULES, type Module } from "@cruzventa/core";
import type { LookChange } from "@cruzventa/db";
import { useApp } from "../context.tsx";
import { useSaving } from "../form.ts";
import { shrinkPhoto } from "../photo.ts";

/** Saves at once, like the theme. */
function useLook() {
  const { store, setBusiness, notify } = useApp();
  const { run } = useSaving();
  return (change: LookChange, after?: () => void) => run(async () => { setBusiness(await store.saveLook(change)); after?.(); notify("saved"); });
}

/** The logo and the main color of the business, in every place where it is seen. */
export function LookPanel() {
  const { business, logo, setLogo, t, notify } = useApp();
  const save = useLook();
  const input = useRef<HTMLInputElement>(null);
  const change = (next: string | null) => save({ logo: next }, () => setLogo(next));
  async function pick(field: HTMLInputElement) {
    const file = field.files?.[0];
    field.value = "";
    if (!file) return;
    let picture: string;
    try {
      picture = await shrinkPhoto(file);
    } catch (error) {
      console.error(error);
      return notify("photo_failed", true);
    }
    await change(picture);
  }
  return (
    <section className="panel stack">
      <h2>{t("look")}</h2>
      <div className="field" role="group" aria-label={t("logo")}>
        <span className="field-label">{t("logo")} <small>({t("optional")})</small></span>
        <div className="logo-row">
          {logo && <img className="logo" src={logo} alt={t("logo")} />}
          <button type="button" className="button" onClick={() => input.current?.click()}>{t(logo ? "logo_change" : "logo_choose")}</button>
          {logo && <button type="button" className="button danger" onClick={() => void change(null)}>{t("logo_remove")}</button>}
        </div>
        <span className="field-note">{t("logo_hint")}</span>
        <input ref={input} type="file" hidden accept="image/*" onChange={(event) => void pick(event.currentTarget)} />
      </div>
      <div className="field" role="group" aria-label={t("brand_color")}>
        <span className="field-label">{t("brand_color")}</span>
        <div className="segments">
          {BRAND_COLORS.map((color) => (
            <button key={color} type="button" className="button" aria-pressed={business.color === color} onClick={() => { if (business.color !== color) void save({ color }); }}>
              <i className="swatch brand" data-brand={color} />{t(`brand_${color}`)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** What this business uses. The rest goes out of sight, with its data kept. */
export function ModulesPanel() {
  const { business, t } = useApp();
  const save = useLook();
  const toggle = (one: Module, on: boolean) => save({ modulesOff: on ? business.modulesOff.filter((other) => other !== one) : [...business.modulesOff, one] });
  return (
    <section className="panel stack">
      <h2>{t("modules")}</h2>
      <p className="muted">{t("modules_hint")}</p>
      <div>
        {MODULES.map((one) => (
          <label className="check" key={one}>
            <input type="checkbox" checked={!business.modulesOff.includes(one)} onChange={(event) => void toggle(one, event.target.checked)} />
            <span>{t(`module_${one}`)}<br /><span className="muted">{t(`module_${one}_hint`)}</span></span>
          </label>
        ))}
      </div>
    </section>
  );
}
