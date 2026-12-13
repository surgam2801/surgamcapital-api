// The mock data has a database of its own, so made-up records can never end up among real ones.
import fs from "node:fs";
import path from "node:path";
import { getTableColumns, gt, is } from "drizzle-orm";
import { MySqlTable, type MySqlColumn } from "drizzle-orm/mysql-core";
import * as schema from "../../drizzle/schema";
import type { Db } from "../api/db";

const DATA_DIR = path.resolve(process.cwd(), ".data");
export const MOCK_OTP = "123456";

/** Settings for a server that runs on mock data. Everything not listed here stays as it is. */
export function mockEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env.NODE_ENV !== "development" && env.NODE_ENV !== "test") throw new Error("Mock data is for development only. Set NODE_ENV=development.");
  const url = env.MOCK_DATABASE_URL || `sqlite:${path.join(DATA_DIR, "api-mock.sqlite")}`;
  const name = url.startsWith("sqlite:") ? path.basename(url.slice("sqlite:".length)) : new URL(url).pathname.slice(1);
  if (name !== ":memory:" && !/mock/i.test(name)) throw new Error("MOCK_DATABASE_URL must name a database containing 'mock', because all its tables are cleared.");
  if (url === env.DATABASE_URL) throw new Error("MOCK_DATABASE_URL and DATABASE_URL must be different databases.");
  if (url.startsWith("sqlite:") && name !== ":memory:") fs.mkdirSync(path.dirname(url.slice("sqlite:".length)), { recursive: true });
  return { ...env, DATABASE_URL: url, FILE_STORE_DIR: path.join(DATA_DIR, "files-mock"), DEV_FIXED_OTP: env.DEV_FIXED_OTP || MOCK_OTP };
}

const tables = Object.values(schema).filter((t) => is(t, MySqlTable)) as MySqlTable[];

/** Empties the database. Fund returns stay: they are real market data and slow to collect. */
export async function clearAll(db: Db): Promise<void> {
  for (const t of tables) if (t !== schema.schemeReturns) await db.delete(t);
}

/** Columns the database fills with the current time, such as `created_at`. */
const stamps = tables.flatMap((table) =>
  (Object.entries(getTableColumns(table)) as [string, MySqlColumn][]).filter(([, c]) => c.getSQLType() === "timestamp" && c.hasDefault).map(([key, column]) => ({ table, key, column })),
);
// MySQL touches `updated_at` whenever a row changes, so it goes last.
stamps.sort((a, b) => Number(a.key === "updatedAt") - Number(b.key === "updatedAt"));

/** Moves the time of rows written since `since` to the simulated time. */
export async function backdate(db: Db, since: Date, to: Date, only?: MySqlTable[]): Promise<void> {
  for (const { table, key, column } of stamps) {
    if (!only || only.includes(table)) await db.update(table).set({ [key]: to }).where(gt(column, since));
  }
}
