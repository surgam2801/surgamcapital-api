import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";
import { actor } from "../../drizzle/columns";
import * as schema from "../../drizzle/schema";
import { checkTables, createTables, isEmpty, type Sql } from "./tables";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Either the pool or an open transaction. */
export type Conn = Db | Tx;

export type Database = {
  db: Db;
  /** Creates the tables in an empty database, then checks them. For development and tests. */
  prepare: () => Promise<void>;
  /** Throws when the tables do not match the code. */
  check: () => Promise<void>;
  close: () => Promise<void>;
};

/**
 * postgres:// or postgresql:// for a real server. pglite:<folder> or pglite:memory runs Postgres
 * inside Node (development and tests only: config.ts refuses it in production).
 */
export function openDb(url: string, opts: { caFile?: string | null } = {}): Database {
  if (url.startsWith("pglite:")) {
    const where = url.slice("pglite:".length);
    const client = where === "memory" ? new PGlite() : new PGlite(where);
    const run: Sql = {
      rows: async (q) => (await client.query<Record<string, unknown>>(q)).rows,
      script: async (text) => void (await client.exec(text)),
    };
    return open(drizzlePglite(client, { schema }) as unknown as Db, run, () => client.close());
  }
  // Timestamps are timestamptz; the session runs in UTC so any date maths in SQL matches the app.
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    options: "-c TimeZone=UTC",
    // With a CA bundle the connection must be TLS and the certificate must check out.
    ...(opts.caFile ? { ssl: { ca: fs.readFileSync(opts.caFile, "utf8"), rejectUnauthorized: true } } : {}),
  });
  const run: Sql = {
    rows: async (q) => (await pool.query(q)).rows,
    script: async (text) => {
      const client = await pool.connect();
      let failed: Error | undefined;
      try {
        await client.query(text);
      } catch (err) {
        failed = err as Error;
        throw err;
      } finally {
        client.release(failed); // a connection left inside a failed transaction is not used again
      }
    },
  };
  return open(drizzlePg(pool, { schema }), run, () => pool.end());
}

function open(db: Db, run: Sql, close: () => Promise<void>): Database {
  // The database keeps old versions of important rows and who changed them. It asks app.usr_id for the latter.
  const transaction = db.transaction.bind(db) as Db["transaction"];
  db.transaction = ((work, config) =>
    transaction(async (tx) => {
      const who = actor.getStore();
      if (who) await tx.execute(sql`select set_config('app.usr_id', ${who}, true)`);
      return work(tx);
    }, config)) as Db["transaction"];
  const check = () => checkTables(run);
  return {
    db,
    check,
    prepare: async () => {
      if (await isEmpty(run)) await createTables(run);
      await check();
    },
    close,
  };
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
