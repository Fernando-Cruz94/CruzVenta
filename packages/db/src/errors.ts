export type StoreErrorReason =
  | "invalid" | "code_taken" | "currency_change" | "currency_prices_too_big" | "tax_in_use" | "not_found" | "sale_changed"
  | "no_shift" | "shift_open";

export class StoreError extends Error {
  readonly reason: StoreErrorReason;
  constructor(reason: StoreErrorReason) {
    super(`Store error: ${reason}`);
    this.reason = reason;
  }
}
