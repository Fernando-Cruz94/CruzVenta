import { useRef, useState } from "react";
import type { Issue } from "@cruzventa/core";
import { useApp } from "./context.tsx";
import type { MessageKey } from "./i18n/index.ts";

export const issueKey = (issue: Issue | "code_taken"): MessageKey => `issue_${issue}`;

/** Runs one save at a time: a double tap never saves twice. */
export function useSaving() {
  const { notify } = useApp();
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  async function run(action: () => Promise<void>): Promise<void> {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    try {
      await action();
    } catch (error) {
      console.error(error);
      notify("error_save", true);
    } finally {
      running.current = false;
      setSaving(false);
    }
  }
  return { saving, run };
}

/** Moves to the first field with a problem, once React has drawn it. */
export function focusFirstError(form: HTMLElement | null): void {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}
