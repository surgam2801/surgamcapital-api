// The mock data has a database of its own, so made-up records can never end up among real ones.
import fs from "node:fs";
import path from "node:path";
import { getTableName, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { amcs, schemeCategories, schemeReturns, schemes } from "../../drizzle/schema";
import type { Db, Tx } from "../api/db";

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

/**
 * Changes rows without the database's own rules about history: it keeps old versions of some rows and
 * never lets transactions be removed. Only for made-up data, and only a superuser can do it.
 */
async function rewrite(db: Db, work: (tx: Tx) => Promise<void>): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await work(tx);
  });
}

// Fund returns stay, with the funds they belong to: they are real market data and slow to collect.
const KEPT: string[] = [amcs, schemeCategories, schemes, schemeReturns].map(getTableName);

/** Empties the database. */
export async function clearAll(db: Db): Promise<void> {
  const found = (await db.execute(sql`select tablename from pg_tables where schemaname = 'public'`)) as unknown as { rows: { tablename: string }[] };
  const names = found.rows.map((r) => r.tablename).filter((t) => !KEPT.includes(t));
  await rewrite(db, async (tx) => void (await tx.execute(sql`truncate ${sql.join(names.map((n) => sql.identifier(n)), sql`, `)}`)));
}

type Stamps = Map<string, string[]>;
const known = new WeakMap<Db, Stamps>();

/** Per table, the columns the database fills with the current time, such as cre_ts. History tables have copies of them. */
async function stampsOf(db: Db): Promise<Stamps> {
  const there = known.get(db);
  if (there) return there;
  const found = (await db.execute(sql`
    select table_name as t, column_name as c from information_schema.columns
    where table_schema = 'public' and data_type = 'timestamp with time zone'
      and (column_default is not null or (table_name like '%\\_hist' and column_name in ('cre_ts', 'updt_ts', 'chg_ts')))`)) as unknown as { rows: { t: string; c: string }[] };
  const stamps: Stamps = new Map();
  for (const { t, c } of found.rows) stamps.set(t, [...(stamps.get(t) ?? []), c]);
  known.set(db, stamps);
  return stamps;
}

/** Moves the time of rows written since `since` to the simulated time. */
export async function backdate(db: Db, since: Date, to: Date, only?: PgTable[]): Promise<void> {
  const stamps = await stampsOf(db);
  const wanted = only?.flatMap((t) => [getTableName(t), `${getTableName(t)}_hist`]);
  await rewrite(db, async (tx) => {
    for (const [table, columns] of stamps) {
      if (wanted && !wanted.includes(table)) continue;
      const late = columns.map((c) => sql`${sql.identifier(c)} > ${since.toISOString()}::timestamptz`);
      const moved = columns.map((c, i) => sql`${sql.identifier(c)} = case when ${late[i]} then ${to.toISOString()}::timestamptz else ${sql.identifier(c)} end`);
      await tx.execute(sql`update ${sql.identifier(table)} set ${sql.join(moved, sql`, `)} where ${sql.join(late, sql` or `)}`);
    }
  });
}
