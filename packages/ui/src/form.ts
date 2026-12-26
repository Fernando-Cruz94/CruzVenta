import { useRef, useState } from "react";
import type { Action, Issue } from "@cruzventa/core";
import { StoreError } from "@cruzventa/db";
import { useApp } from "./context.tsx";
import type { MessageKey } from "./i18n/index.ts";

export const issueKey = (issue: Issue | "code_taken"): MessageKey => `issue_${issue}`;

const isForbidden = (error: unknown): error is StoreError => error instanceof StoreError && error.reason === "not_allowed";

/** Runs one save at a time: a double tap never saves twice. */
export function useSaving() {
  const { notify, allow } = useApp();
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  async function run(action: () => Promise<void>): Promise<void> {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    try {
      try {
        await action();
      } catch (error) {
        // Asked for only when the screen did not ask before, or the approval ended meanwhile.
        if (!isForbidden(error)) throw error;
        if (!error.detail || !(await allow(error.detail as Action))) return notify("not_allowed");
        await action();
      }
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

/** What was on screen is not true any more: nothing was charged, and it has to be read again. */
export const staleReason = (error: unknown): "sale_changed" | "order_changed" | "points_changed" | null =>
  (error instanceof StoreError && (error.reason === "sale_changed" || error.reason === "order_changed" || error.reason === "points_changed") ? error.reason : null);
