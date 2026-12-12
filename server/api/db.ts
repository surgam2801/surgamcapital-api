import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "../../drizzle/schema";
import { createSqlitePool } from "./sqlite";

export type Db = MySql2Database<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Either the pool or an open transaction. */
export type Conn = Db | Tx;

export function openDb(url: string): { db: Db; close: () => Promise<void> } {
  if (url.startsWith("sqlite:")) {
    const pool = createSqlitePool(url.slice("sqlite:".length), schema);
    return { db: drizzle(pool as never, { schema, mode: "default" }) as unknown as Db, close: () => pool.end() };
  }
  const pool = mysql.createPool({ uri: url, timezone: "Z", connectionLimit: 10 });
  // Drizzle reads and writes timestamps as UTC, so the session must use UTC too.
  pool.pool.on("connection", (c: { query(sql: string): void }) => c.query("SET time_zone = '+00:00'"));
  return { db: drizzle(pool, { schema, mode: "default" }) as unknown as Db, close: () => pool.end() };
}

/** True when a write failed because a unique value already exists. */
export function isDuplicate(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "ER_DUP_ENTRY") return true;
  }
  return false;
}

export const affected = (res: unknown) => (res as [{ affectedRows: number }])[0].affectedRows;
export const insertId = (res: unknown) => (res as [{ insertId: number }])[0].insertId;
