export type StoreErrorReason =
  | "invalid" | "code_taken" | "currency_change" | "currency_prices_too_big" | "tax_in_use" | "not_found" | "sale_changed"
  | "no_shift" | "shift_open" | "count_open"
  | "not_allowed" | "pin_wrong" | "pin_wait" | "last_owner" | "name_taken" | "already_returned"
  | "bill_changed" | "too_many" | "supplier_owed";

export class StoreError extends Error {
  readonly reason: StoreErrorReason;
  /** For a taken code, which one. For a wait, how many seconds. For something not allowed, what. */
  readonly detail: string | null;
  constructor(reason: StoreErrorReason, detail: string | null = null) {
    super(`Store error: ${reason}`);
    this.reason = reason;
    this.detail = detail;
  }
}
