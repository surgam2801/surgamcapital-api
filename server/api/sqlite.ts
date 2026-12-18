// A small stand-in for a MySQL connection pool, backed by Node's built-in SQLite.
// It lets the API and its tests run on a machine without a MySQL server. Development and tests
// only: config.ts refuses it in production. Run the tests with TEST_DATABASE_URL to use real MySQL.
import { createRequire } from "node:module";
import { getTableConfig, MySqlTable, type MySqlColumn } from "drizzle-orm/mysql-core";
import { is, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

type Statement = {
  all(...p: unknown[]): unknown[];
  run(...p: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  columns(): { type: string | null }[];
  setReturnArrays(on: boolean): void;
};
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };

const dialect = new MySqlDialect();
const quote = (v: string) => `'${v.replace(/'/g, "''")}'`;

function defaultLiteral(col: MySqlColumn): string | null {
  if (!col.hasDefault || col.default === undefined) return null;
  const d: unknown = col.default;
  if (is(d, SQL)) {
    const text = dialect.sqlToQuery(d).sql;
    return /now\(\)/i.test(text) ? "CURRENT_TIMESTAMP" : text;
  }
  if (typeof d === "boolean") return d ? "1" : "0";
  if (typeof d === "number") return String(d);
  return quote(String(d));
}

function createTable(table: MySqlTable): string[] {
  const cfg = getTableConfig(table);
  const cols = cfg.columns.map((c) => {
    const type = c.getSQLType();
    if (c.primary && type === "int") return `\`${c.name}\` INTEGER PRIMARY KEY AUTOINCREMENT`;
    const parts = [`\`${c.name}\``];
    const length = /^varchar\((\d+)\)$/.exec(type)?.[1];
    if (/^decimal/.test(type)) parts.push("TEXT");
    else if (/^(int|boolean)/.test(type)) parts.push("INTEGER");
    else parts.push(type === "json" ? "JSON" : "TEXT COLLATE NOCASE"); // MySQL compares text without case
    if (c.primary) parts.push("PRIMARY KEY");
    if (c.notNull) parts.push("NOT NULL");
    if (c.isUnique) parts.push("UNIQUE");
    const dflt = defaultLiteral(c);
    if (dflt !== null) parts.push(`DEFAULT ${dflt}`);
    // Keep the limits MySQL enforces, so a bad value fails here too.
    if (length) parts.push(`CHECK (length(\`${c.name}\`) <= ${length})`);
    if (c.enumValues?.length) parts.push(`CHECK (\`${c.name}\` IN (${c.enumValues.map(quote).join(", ")}))`);
    return parts.join(" ");
  });
  const out = [`CREATE TABLE IF NOT EXISTS \`${cfg.name}\` (${cols.join(", ")})`];
  for (const i of cfg.indexes) {
    const on = i.config.columns.map((c) => `\`${(c as MySqlColumn).name}\``).join(", ");
    out.push(`CREATE ${i.config.unique ? "UNIQUE " : ""}INDEX IF NOT EXISTS \`${i.config.name}\` ON \`${cfg.name}\` (${on})`);
  }
  return out;
}

/** The column list of a CREATE TABLE statement, so two statements can be compared whatever the table is called. */
const columnPart = (sql: string) => sql.slice(sql.indexOf("(")).replace(/\s+/g, " ").trim();

/**
 * A local file made before the schema changed (a column added, an allowed value changed) gets the
 * new table. An empty table is dropped; a table with rows is rebuilt and its rows copied across,
 * so a developer's local data survives. If the rows do not fit the new table, it is left as it was
 * and a warning says how to start again.
 */
function upgradeIfOutdated(db: Database, file: string, table: string, createSql: string, columns: string[]) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").all(table)[0] as { sql: string } | undefined;
  if (!row || columnPart(row.sql) === columnPart(createSql)) return;
  if (!db.prepare(`SELECT 1 FROM \`${table}\` LIMIT 1`).all().length) {
    db.exec(`DROP TABLE \`${table}\``);
    return;
  }
  const have = (db.prepare(`PRAGMA table_info(\`${table}\`)`).all() as { name: string }[]).map((c) => c.name);
  const common = columns.filter((c) => have.includes(c)).map((c) => `\`${c}\``).join(", ");
  const temp = `${table}__upgrade`;
  db.exec("BEGIN");
  try {
    db.exec(`DROP TABLE IF EXISTS \`${temp}\``);
    db.exec(`CREATE TABLE \`${temp}\` ${columnPart(createSql)}`);
    db.exec(`INSERT INTO \`${temp}\` (${common}) SELECT ${common} FROM \`${table}\``);
    db.exec(`DROP TABLE \`${table}\``);
    db.exec(`ALTER TABLE \`${temp}\` RENAME TO \`${table}\``);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    console.warn(`[sqlite] ${file}: table ${table} is out of date and its rows do not fit the new table (${(err as Error).message}). It is left as it was; delete the file to start again.`);
  }
}

/** Drizzle writes `default` for omitted columns in MySQL inserts; SQLite has no such keyword. */
function replaceDefaults(sql: string, defaults: Map<string, Map<string, string | null>>): string {
  const head = /^insert (?:or ignore )?into `([^`]+)` \(([^)]*)\) values /i.exec(sql);
  if (!head) return sql;
  const columns = head[2].split(",").map((c) => c.trim().replace(/`/g, ""));
  const table = defaults.get(head[1]);
  let depth = 0;
  let col = 0;
  let out = head[0];
  const rest = sql.slice(head[0].length);
  const token = /\(|\)|,|\bdefault\b|\bon conflict\b|'(?:[^']|'')*'|[^(),'\s]+|\s+/gi;
  let tuple = true;
  for (const [t] of rest.matchAll(token)) {
    const low = t.toLowerCase();
    if (low === "on conflict") tuple = false;
    if (!tuple) {
      out += t;
      continue;
    }
    if (t === "(") {
      depth++;
      if (depth === 1) col = 0;
    } else if (t === ")") depth--;
    else if (t === "," && depth === 1) col++;
    out += low === "default" && depth === 1 ? (table?.get(columns[col]) ?? "NULL") : t;
  }
  return out;
}

function translate(sql: string, defaults: Map<string, Map<string, string | null>>): string {
  const s = sql
    .replace(/^insert ignore into/i, "insert or ignore into")
    .replace(/ for update$/i, "")
    .replace(/ on duplicate key update /i, " on conflict do update set ")
    .replace(/\bvalues\(`([^`]+)`\)/gi, "excluded.`$1`");
  return replaceDefaults(s, defaults);
}

const bind = (v: unknown) => (typeof v === "boolean" ? (v ? 1 : 0) : v === undefined ? null : v);

type Query = { sql: string; values?: unknown[]; rowsAsArray?: boolean };

/** Returns an object with the parts of a mysql2 promise pool that Drizzle uses. */
export function createSqlitePool(file: string, schema: Record<string, unknown>) {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (f: string) => Database };
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  const defaults = new Map<string, Map<string, string | null>>();
  for (const t of Object.values(schema)) {
    if (!is(t, MySqlTable)) continue;
    const cfg = getTableConfig(t);
    defaults.set(cfg.name, new Map(cfg.columns.map((c) => [c.name, defaultLiteral(c)])));
    const ddls = createTable(t);
    upgradeIfOutdated(db, file, cfg.name, ddls[0], cfg.columns.map((c) => c.name));
    for (const ddl of ddls) db.exec(ddl);
  }

  // One connection, so a transaction holds this lock and everything else waits for it.
  let tail: Promise<void> = Promise.resolve();
  async function acquire(): Promise<() => void> {
    const prev = tail;
    let release!: () => void;
    tail = new Promise<void>((r) => (release = r));
    let timer: NodeJS.Timeout | undefined;
    const stuck = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("sqlite: waited 10s. Is the outer db used inside a transaction?")), 10_000);
    });
    try {
      await Promise.race([prev, stuck]);
    } catch (err) {
      release();
      throw err;
    } finally {
      clearTimeout(timer);
    }
    return release;
  }

  function run(q: Query | string, params: unknown[] = []) {
    const query = typeof q === "string" ? { sql: q } : q;
    const values = (query.values ?? params).map(bind);
    const sql = translate(query.sql, defaults);
    try {
      const stmt = db.prepare(sql);
      if (/^\s*(\(?select|with)\b/i.test(sql)) {
        const json = stmt.columns().map((c) => c.type === "JSON");
        if (query.rowsAsArray) stmt.setReturnArrays(true);
        const rows = stmt.all(...values);
        if (query.rowsAsArray && json.includes(true)) {
          for (const row of rows as unknown[][]) json.forEach((j, i) => j && typeof row[i] === "string" && (row[i] = JSON.parse(row[i] as string)));
        }
        return [rows, []];
      }
      const r = stmt.run(...values);
      return [{ affectedRows: Number(r.changes), insertId: Number(r.lastInsertRowid) }, []];
    } catch (err) {
      if (/UNIQUE constraint failed/.test((err as Error).message)) {
        throw Object.assign(new Error((err as Error).message), { code: "ER_DUP_ENTRY", errno: 1062 });
      }
      throw err;
    }
  }

  async function single(q: Query | string, params?: unknown[]) {
    const release = await acquire();
    try {
      return run(q, params);
    } finally {
      release();
    }
  }

  return {
    query: single,
    execute: single,
    async getConnection() {
      const release = await acquire();
      const inTx = async (q: Query | string, params?: unknown[]) => run(q, params);
      return { query: inTx, execute: inTx, release };
    },
    async end() {
      db.close();
    },
  };
}
