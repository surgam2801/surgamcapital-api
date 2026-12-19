import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import * as schema from "../../drizzle/schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Either the pool or an open transaction. */
export type Conn = Db | Tx;

export const MIGRATIONS_DIR = path.resolve(process.cwd(), "drizzle/migrations");

/**
 * postgres:// or postgresql:// for a real server. pglite:<folder> or pglite:memory runs Postgres
 * inside Node (development and tests only: config.ts refuses it in production).
 */
export function openDb(url: string, opts: { caFile?: string | null } = {}): { db: Db; migrate: () => Promise<void>; close: () => Promise<void> } {
  if (url.startsWith("pglite:")) {
    const where = url.slice("pglite:".length);
    const client = where === "memory" ? new PGlite() : new PGlite(where);
    const db = drizzlePglite(client, { schema });
    return {
      db: db as unknown as Db,
      migrate: () => migratePglite(db, { migrationsFolder: MIGRATIONS_DIR }),
      close: () => client.close(),
    };
  }
  // Timestamps are timestamptz; the session runs in UTC so any date maths in SQL matches the app.
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    options: "-c TimeZone=UTC",
    // With a CA bundle the connection must be TLS and the certificate must check out.
    ...(opts.caFile ? { ssl: { ca: fs.readFileSync(opts.caFile, "utf8"), rejectUnauthorized: true } } : {}),
  });
  const db = drizzlePg(pool, { schema });
  return { db, migrate: () => migratePg(db, { migrationsFolder: MIGRATIONS_DIR }), close: () => pool.end() };
}

/** True when a write failed because a unique value already exists (Postgres unique_violation). */
export function isDuplicate(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return true;
  }
  return false;
}

/** Rows changed by an update or delete. node-postgres says rowCount; PGlite says affectedRows. */
export const affected = (res: unknown) => {
  const r = res as { rowCount?: number | null; affectedRows?: number };
  return r.rowCount ?? r.affectedRows ?? 0;
};

/** The id from an insert ending in `.returning({ id: table.id })`. */
export const insertId = (rows: { id: number }[]) => rows[0].id;
