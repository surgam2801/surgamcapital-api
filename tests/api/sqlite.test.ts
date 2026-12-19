import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { int, mysqlEnum, mysqlTable, varchar } from "drizzle-orm/mysql-core";
import { createSqlitePool } from "../../server/api/sqlite";

type Db = { exec(sql: string): void; prepare(sql: string): { all(...p: unknown[]): unknown[] }; close(): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (f: string) => Db };

// The newer shape of a table: a column added and an allowed value changed.
const people = mysqlTable("people", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 40 }).notNull(),
  source: mysqlEnum("source", ["SALARY", "ROYALTY"]),
  pan: varchar("pan", { length: 10 }),
});

const dirs: string[] = [];
function oldFile(rows: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqlite-upgrade-"));
  dirs.push(dir);
  const file = path.join(dir, "local.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE `people` (`id` INTEGER PRIMARY KEY AUTOINCREMENT, `name` TEXT NOT NULL, `source` TEXT CHECK (`source` IN ('SALARY', 'SAVINGS')))");
  for (const r of rows) db.exec(`INSERT INTO people (name, source) VALUES (${r})`);
  db.close();
  return file;
}
const read = (file: string, sql: string) => {
  const db = new DatabaseSync(file);
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
};

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("local SQLite file made with an older schema", () => {
  it("keeps the rows and gains the new column and allowed values", async () => {
    const file = oldFile(["'Priya', 'SALARY'"]);
    const pool = createSqlitePool(file, { people });
    await pool.end?.();
    expect(read(file, "SELECT id, name, source, pan FROM people")).toEqual([{ id: 1, name: "Priya", source: "SALARY", pan: null }]);
    const db = new DatabaseSync(file);
    db.exec("INSERT INTO people (name, source) VALUES ('Rohan', 'ROYALTY')"); // refused by the old table
    db.close();
  });

  it("leaves the table as it was, with a warning, when old rows do not fit", async () => {
    const file = oldFile(["'Anita', 'SAVINGS'"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pool = createSqlitePool(file, { people });
    await pool.end?.();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/people is out of date.*delete the file/));
    warn.mockRestore();
    expect(read(file, "SELECT name, source FROM people")).toEqual([{ name: "Anita", source: "SAVINGS" }]); // nothing lost
  });

  it("leaves an up-to-date table alone", async () => {
    const file = oldFile([]);
    const first = createSqlitePool(file, { people });
    await first.end?.();
    const db = new DatabaseSync(file);
    db.exec("INSERT INTO people (name) VALUES ('Kept')");
    db.close();
    const second = createSqlitePool(file, { people });
    await second.end?.();
    expect(read(file, "SELECT name FROM people")).toEqual([{ name: "Kept" }]);
  });
});
