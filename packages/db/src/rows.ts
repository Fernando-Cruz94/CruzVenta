import type { SqlValue, Statement } from "./driver.ts";

/** The open shift of a device. Its only parameter is the device. */
export const OPEN_SHIFT = `SELECT s.id FROM shifts s WHERE s.device_id = ? AND NOT EXISTS (SELECT 1 FROM shift_closings c WHERE c.shift_id = s.id)`;

export function insertRow(table: string, values: Record<string, SqlValue>, now: string, deviceId: string): Statement {
  const row = { ...values, created_at: now, updated_at: now, device_id: deviceId };
  const names = Object.keys(row);
  return { sql: `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, params: Object.values(row) };
}
