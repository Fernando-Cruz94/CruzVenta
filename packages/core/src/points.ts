import { MAX_MINOR, type Minor } from "./money.ts";

/** What a shop gives to who comes back. Both amounts are in the main currency. */
export interface PointsRule {
  /** One point for each time this much is bought. */
  per: Minor;
  /** What a point takes off a sale. */
  value: Minor;
}
export const MAX_POINTS = 10_000_000;

const isAmount = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= MAX_MINOR;
/** A point worth as much as what earns it would give everything away. */
export const isPointsRuleValid = ({ per, value }: PointsRule): boolean => isAmount(per) && isAmount(value) && value < per;

export const pointsEarned = (total: Minor, rule: PointsRule | null): number => (rule ? Math.floor(total / rule.per) : 0);

/** As many of the wanted points as fit in the total. They are used whole. */
export function pointsOff(wanted: number, total: Minor, rule: PointsRule | null): { points: number; off: Minor } {
  const points = rule && wanted > 0 ? Math.min(wanted, Math.floor(total / rule.value)) : 0;
  return { points, off: rule ? points * rule.value : 0 };
}

/** What a sale still earns when only a part of it was kept. */
export const pointsKept = (earned: number, kept: Minor, total: Minor): number =>
  (kept <= 0 || total <= 0 ? 0 : Math.min(earned, Number((BigInt(earned) * BigInt(kept)) / BigInt(total))));

/** What the rule gives back of each purchase, as a percentage with two decimals. */
export const pointsReturn = ({ per, value }: PointsRule): number => Math.round((value * 10_000) / per);
