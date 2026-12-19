// The mock data has a database of its own, so made-up records can never end up among real ones.
import fs from "node:fs";
import path from "node:path";
import { getTableColumns, gt, is } from "drizzle-orm";
import { PgTable, type PgColumn } from "drizzle-orm/pg-core";
import * as schema from "../../drizzle/schema";
import type { Db } from "../api/db";

const DATA_DIR = path.resolve(process.cwd(), ".data");
export const MOCK_OTP = "123456";

/** Settings for a server that runs on mock data. Everything not listed here stays as it is. */
export function mockEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env.NODE_ENV !== "development" && env.NODE_ENV !== "test") throw new Error("Mock data is for development only. Set NODE_ENV=development.");
  const url = env.MOCK_DATABASE_URL || `pglite:${path.join(DATA_DIR, "pglite-mock")}`;
  const local = url.startsWith("pglite:") ? url.slice("pglite:".length) : null;
  const name = local !== null ? path.basename(local) : new URL(url).pathname.slice(1);
  if (local !== "memory" && !/mock/i.test(name)) throw new Error("MOCK_DATABASE_URL must name a database containing 'mock', because all its tables are cleared.");
  if (url === env.DATABASE_URL) throw new Error("MOCK_DATABASE_URL and DATABASE_URL must be different databases.");
  if (local !== null && local !== "memory") fs.mkdirSync(path.dirname(local), { recursive: true });
  return { ...env, DATABASE_URL: url, FILE_STORE_DIR: path.join(DATA_DIR, "files-mock"), DEV_FIXED_OTP: env.DEV_FIXED_OTP || MOCK_OTP };
}

const tables = Object.values(schema).filter((t) => is(t, PgTable)) as PgTable[];

/** Empties the database. Fund returns stay: they are real market data and slow to collect. */
export async function clearAll(db: Db): Promise<void> {
  for (const t of tables) if (t !== schema.schemeReturns) await db.delete(t);
}

/** Columns the database fills with the current time, such as `created_at`. */
const stamps = tables.flatMap((table) =>
  (Object.entries(getTableColumns(table)) as [string, PgColumn][]).filter(([, c]) => c.getSQLType().startsWith("timestamp") && c.hasDefault).map(([key, column]) => ({ table, key, column })),
);
// Drizzle sets `updated_at` whenever a row changes, so it goes last.
stamps.sort((a, b) => Number(a.key === "updatedAt") - Number(b.key === "updatedAt"));

/** Moves the time of rows written since `since` to the simulated time. */
export async function backdate(db: Db, since: Date, to: Date, only?: PgTable[]): Promise<void> {
  for (const { table, key, column } of stamps) {
    if (!only || only.includes(table)) await db.update(table).set({ [key]: to }).where(gt(column, since));
  }
}
