import type { Issue } from "./models.ts";
import { cleanText } from "./text.ts";

export const ROLES = ["owner", "cashier"] as const;
export type Role = (typeof ROLES)[number];

/** What an owner can let a cashier do always. */
export const PERMISSIONS = ["products", "stock", "cash_out", "costs"] as const;
export type Permission = (typeof PERMISSIONS)[number];
/** The rest always needs an owner, who can also be there just to write the PIN. */
export type Action = Permission | "refund" | "bill_cancel" | "discount" | "customer_remove" | "excel" | "promotions" | "settings" | "users";

export interface User {
  id: string;
  name: string;
  role: Role;
  permissions: Permission[];
}
export interface UserInput extends Omit<User, "id"> {
  /** Null leaves the one it had. */
  pin: string | null;
}

export const isAllowed = (user: User, action: Action): boolean =>
  user.role === "owner" || (user.permissions as readonly string[]).includes(action);

export const isPin = (text: string): boolean => /^\d{4,6}$/.test(text);

export function checkUser({ name, role, permissions, pin }: UserInput, isNew: boolean): { name?: Issue; pin?: Issue } {
  if (!ROLES.includes(role) || permissions.some((one) => !PERMISSIONS.includes(one))) throw new RangeError("Unknown role or permission");
  const clean = cleanText(name);
  return {
    ...(!clean ? { name: "name_required" as const } : clean.length > 40 && { name: "user_name_too_long" as const }),
    ...((pin === null ? isNew : !isPin(pin)) && { pin: "pin_invalid" as const }),
  };
}

/** Without the letters and numbers that look alike on paper. */
const CODE_LETTERS = "ACDEFGHJKMNPQRTUVWXY34679";
const CODE_LENGTH = 12;

/** Opens the program when the owner forgets the PIN. */
export function newRecoveryCode(): string {
  let code = "";
  while (code.length < CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    // The last bytes would make some letters more likely than others.
    if (byte! < 250) code += CODE_LETTERS[byte! % CODE_LETTERS.length];
  }
  return code.replace(/(.{4})(?=.)/g, "$1-");
}
export const cleanCode = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, "");

const FREE_TRIES = 5;
export const MAX_WAIT = 15 * 60_000;
/** How long to wait after so many wrong PINs in a row. */
export const waitAfter = (fails: number): number => (fails < FREE_TRIES ? 0 : Math.min(MAX_WAIT, 30_000 * 2 ** Math.min(10, fails - FREE_TRIES)));

export const LOCK_MINUTES = [0, 1, 5, 15, 30] as const;
