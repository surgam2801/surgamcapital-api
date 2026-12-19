// Applies drizzle/migrations to DATABASE_URL and exits. Production runs this once per deploy,
// before the new server starts: `npm run migrate:prod` (no dev dependencies needed).
import "dotenv/config";
import { openDb } from "./api/db";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[migrate] DATABASE_URL is not set");
  process.exit(1);
}
const { migrate, close } = openDb(url, { caFile: process.env.DATABASE_CA_FILE || null });
try {
  await migrate();
  console.log("[migrate] database is up to date");
} catch (err) {
  console.error(`[migrate] failed: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await close();
}
