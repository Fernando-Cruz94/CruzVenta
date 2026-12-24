export type StoreErrorReason =
  | "invalid" | "code_taken" | "currency_change" | "currency_prices_too_big" | "tax_in_use" | "not_found" | "sale_changed"
  | "no_shift" | "shift_open" | "count_open";

export class StoreError extends Error {
  readonly reason: StoreErrorReason;
  /** For a taken code, which one. */
  readonly detail: string | null;
  constructor(reason: StoreErrorReason, detail: string | null = null) {
    super(`Store error: ${reason}`);
    this.reason = reason;
    this.detail = detail;
  }
}
