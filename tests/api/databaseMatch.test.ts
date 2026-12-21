// The database belongs to surgamcapital-db. This compares drizzle/schema.ts with the tables its files make,
// so a change in one repository without the other fails here and not for an investor.
import { getTableColumns, getTableName, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../../server/api/db";
import { TABLES, tableFiles } from "../../server/api/tables";
import { startApi, type Harness } from "./harness";

type Column = { t: string; c: string; type: string; nullable: boolean; filled: boolean; length: number | null };
let h: Harness;
let columns: Map<string, Column>;

beforeAll(async () => {
  h = await startApi();
  const found = (await h.deps.db.execute(sql`
    select table_name as t, column_name as c, data_type as type, is_nullable = 'YES' as nullable,
           column_default is not null or is_identity = 'YES' or is_generated = 'ALWAYS' as filled, character_maximum_length as length
    from information_schema.columns where table_schema = 'public'`)) as unknown as { rows: Column[] };
  columns = new Map(found.rows.map((r) => [`${r.t}.${r.c}`, r]));
});
afterAll(() => h.close());

const mapped = TABLES.flatMap((t) => (Object.values(getTableColumns(t)) as PgColumn[]).map((col) => ({ name: `${getTableName(t)}.${col.name}`, table: getTableName(t), col })));
// Types that read and write alike.
const kind = (type: string) =>
  /^(bigint|int8|integer|int4|smallint|int2|bigserial|serial)/.test(type) ? "whole number"
  : /^(character|varchar|char|text)/.test(type) && !/\[\]/.test(type) ? "text"
  : /^(timestamp with time zone|timestamptz|timestamp.*with time zone)/.test(type) ? "time"
  : /^(numeric|decimal)/.test(type) ? "decimal"
  : /\[\]|ARRAY/.test(type) ? "list"
  : type.replace(" without time zone", "");

describe("the API and the surgamcapital-db tables", () => {
  it("agree on every table and column", () => {
    expect(mapped.length).toBeGreaterThan(400);
    expect(mapped.filter((m) => !columns.has(m.name)).map((m) => m.name)).toEqual([]);
  });

  it("agree on every type", () => {
    const wrong = mapped.filter((m) => columns.has(m.name) && kind(m.col.getSQLType()) !== kind(columns.get(m.name)!.type));
    expect(wrong.map((m) => `${m.name}: ${m.col.getSQLType()} here, ${columns.get(m.name)!.type} there`)).toEqual([]);
  });

  it("agree on what may be empty", () => {
    const at = (m: (typeof mapped)[number]) => columns.get(m.name)!;
    // Reading a null the code does not expect, or leaving out a value the database insists on.
    const unexpected = mapped.filter((m) => m.col.notNull && at(m).nullable && !at(m).filled).map((m) => `${m.name} can be null`);
    const refused = mapped.filter((m) => !m.col.notNull && !at(m).nullable && !at(m).filled).map((m) => `${m.name} is required`);
    expect([...unexpected, ...refused]).toEqual([]);
  });

  it("leave no required column unknown to the code", () => {
    const used = new Set(mapped.map((m) => m.table));
    const known = new Set(mapped.map((m) => m.name));
    const unknown = [...columns.values()].filter((c) => used.has(c.t) && !c.nullable && !c.filled && !known.has(`${c.t}.${c.c}`));
    expect(unknown.map((c) => `${c.t}.${c.c}`)).toEqual([]);
  });

  it("refuses a database that is missing something, and never changes it", async () => {
    expect(tableFiles().length).toBeGreaterThan(5);
    const { db, prepare, check, close } = openDb("pglite:memory");
    try {
      await expect(check()).rejects.toThrow(/does not match/);
      await db.execute(sql`create table something_else (id int)`);
      await expect(prepare()).rejects.toThrow(/does not match.*Missing/);
      const left = (await db.execute(sql`select tablename from pg_tables where schemaname = 'public'`)) as unknown as { rows: unknown[] };
      expect(left.rows).toHaveLength(1);
    } finally {
      await close();
    }
  });
});
