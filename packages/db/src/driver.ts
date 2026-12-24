export type SqlValue = string | number | null;

export interface Statement {
  sql: string;
  params?: SqlValue[];
}

/** The only thing each platform has to provide. */
export interface SqlDriver {
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Runs every statement in one transaction: all of them are saved, or none. */
  batch(statements: Statement[]): Promise<void>;
  /** Makes a verified copy of the database before a schema upgrade. */
  backup?(label: string): Promise<void>;
}
