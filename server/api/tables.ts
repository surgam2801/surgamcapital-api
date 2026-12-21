// The database's tables come from the surgamcapital-db repository, never from this one. A new, empty
// development or test database is built from its files. Every other database is only checked: when a
// table or column the code needs is missing, the server says so in its log and /api/v1 stays off.
import fs from "node:fs";
import path from "node:path";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "../../drizzle/schema";

/** Runs SQL and gives back its rows. `script` may hold several statements. */
export type Sql = { rows: (query: string) => Promise<Record<string, unknown>[]>; script: (text: string) => Promise<void> };

export const TABLES = Object.values(schema).filter((t) => is(t, PgTable)) as PgTable[];
const SETUP = "postgres/create_tables.sql";

/** The surgamcapital-db checkout: DB_REPO_DIR, or the folder next to this one (each clone may sit in a folder of its own). */
export function dbRepoDir(): string {
  const places = process.env.DB_REPO_DIR ? [process.env.DB_REPO_DIR] : ["../surgamcapital-db", "../../surgamcapital-db/surgamcapital-db"];
  const found = places.map((p) => path.resolve(process.cwd(), p)).find((p) => fs.existsSync(path.join(p, SETUP)));
  if (!found) throw new Error(`The database's tables are in the surgamcapital-db repository, which was not found at ${places.join(" or ")}. Clone it next to this one, or set DB_REPO_DIR.`);
  return found;
}

/** The files that create every table, in order: the ones create_tables.sql includes. */
export function tableFiles(dir = dbRepoDir()): string[] {
  const setup = path.join(dir, SETUP);
  const files = [...fs.readFileSync(setup, "utf8").matchAll(/^\\ir +(\S+)/gm)].map((m) => path.join(path.dirname(setup), m[1]));
  if (!files.length) throw new Error(`${setup} includes no files`);
  return files;
}

export async function createTables(sql: Sql): Promise<void> {
  // One transaction: all tables or none.
  const files = tableFiles().map((f) => fs.readFileSync(f, "utf8"));
  await sql.script(["BEGIN;", ...files, "COMMIT;"].join("\n"));
}

export async function isEmpty(sql: Sql): Promise<boolean> {
  const rows = await sql.rows("select 1 from pg_tables where schemaname = 'public' limit 1");
  return rows.length === 0;
}

/** Throws when the code needs a table or column the database does not have. */
export async function checkTables(sql: Sql): Promise<void> {
  const rows = await sql.rows("select table_name || '.' || column_name as col from information_schema.columns where table_schema = 'public'");
  const there = new Set(rows.map((r) => r.col));
  const missing = TABLES.flatMap((t) => Object.values(getTableColumns(t)).map((c) => `${getTableName(t)}.${c.name}`)).filter((c) => !there.has(c));
  if (!missing.length) return;
  const some = missing.slice(0, 5).join(", ") + (missing.length > 5 ? ` and ${missing.length - 5} more` : "");
  throw new Error(`The database does not match this version of the API. Missing: ${some}. Bring it up to date with the files in surgamcapital-db/postgres. A development database in a folder can simply be deleted: it is made again at the next start.`);
}
