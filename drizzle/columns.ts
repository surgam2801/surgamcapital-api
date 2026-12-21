// Column helpers for schema.ts: the audit columns every table has, and columns whose stored form differs
// from the form the API works with. The stored form is always the database's own.
import { AsyncLocalStorage } from "node:async_hooks";
import { bigint, customType, timestamp, varchar } from "drizzle-orm/pg-core";

/** Who the current request acts for: a usr_id. Written to cre_usr_id and updt_usr_id, and read by the history triggers. */
export const actor = new AsyncLocalStorage<string>();
export const SYSTEM_ACTOR = "API";
export const currentActor = () => actor.getStore() ?? SYSTEM_ACTOR;

export const id = (name: string) => bigint(name, { mode: "number" }).primaryKey().generatedAlwaysAsIdentity();
/** Points at another table's id. */
export const ref = (name: string) => bigint(name, { mode: "number" });
export const ts = (name: string) => timestamp(name, { withTimezone: true });

/** The four columns at the end of every table. The database fills them on insert; the app sets updt_* on each change. */
export const audit = () => ({
  createdAt: ts("cre_ts").defaultNow().notNull(),
  createdBy: varchar("cre_usr_id", { length: 32 }).$defaultFn(currentActor),
  updatedAt: ts("updt_ts").defaultNow().$onUpdate(() => new Date()).notNull(),
  updatedBy: varchar("updt_usr_id", { length: 32 }).$onUpdate(currentActor),
});

type Codec<T> = { to: (value: T) => string; from: (stored: string) => T; type?: string };
const coded = <T>({ to, from, type = "varchar" }: Codec<T>) => customType<{ data: T; driverData: string }>({ dataType: () => type, toDriver: to, fromDriver: from });

function codes<T extends string | number>(pairs: [T, string][]): Codec<T> {
  return {
    to(value) {
      const found = pairs.find(([v]) => v === value);
      if (!found) throw new Error(`"${value}" has no code in the database`);
      return found[1];
    },
    from(stored) {
      const found = pairs.find(([, c]) => c === stored);
      if (!found) throw new Error(`The database code "${stored}" is not known to the API`);
      return found[0];
    },
  };
}

/** Riskometer levels, 1 (Low) to 6 (Very High). */
export const riskLevel = coded(codes<number>([[1, "LOW"], [2, "LOW_TO_MODERATE"], [3, "MODERATE"], [4, "MODERATELY_HIGH"], [5, "HIGH"], [6, "VERY_HIGH"]]));

/** An order line waits (QUEUED) before it goes to the exchange; the database calls that PENDING. */
export const lineStatus = coded(codes([["QUEUED", "PENDING"], ["SUBMITTED", "SUBMITTED"], ["ALLOTTED", "ALLOTTED"], ["REJECTED", "REJECTED"], ["FAILED", "FAILED"]]));

export const paymentStatus = coded(codes([["PENDING", "PENDING"], ["PROCESSING", "PROCESSING"], ["SUCCESS", "SUCCESSFUL"], ["FAILED", "FAILED"], ["REFUNDED", "REFUNDED"]]));

/** "Cash-like" is stored as CASH_LIKE, "Mother-in-law" as MOTHER_IN_LAW. Reading gives a capital first letter. */
const wordCode = (joiner: string): Codec<string> => ({
  to: (v) => v.trim().toUpperCase().replace(/[\s-]+/g, "_"),
  from: (c) => c.charAt(0) + c.slice(1).toLowerCase().replace(/_/g, joiner),
});
export const assetClassCode = coded(wordCode("-"));
export const relationCode = coded(wordCode(" "));

/** Only the last four characters are stored. */
export const maskedPan = coded<string>({ to: (v) => v.slice(-4), from: (v) => `******${v}` });
export const maskedAccount = coded<string>({ to: (v) => v.slice(-4), from: (v) => `••${v}` });

/** Crore in the API, rupees in the database. Text on both sides, so no digit is lost on the way in. */
export const crore = coded<string>({
  type: "numeric",
  to: (v) => (Number(v) * 1e7).toFixed(2),
  from: (v) => (Number(v) / 1e7).toFixed(2),
});
