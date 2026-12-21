import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { users } from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch {
      console.warn("[Database] Failed to connect");
      _db = null;
    }
  }
  return _db;
}

/**
 * Notes a web sign-in on an account that already exists. Accounts are only made by registering in the
 * app: the database needs a username, an email and a verified mobile, which the web sign-in does not give.
 */
export async function recordSignIn(openId: string, at: Date): Promise<void> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot record the sign-in: database not available");
    return;
  }
  await db.update(users).set({ lastSignedIn: at }).where(eq(users.openId, openId));
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);

  return result.length > 0 ? result[0] : undefined;
}
