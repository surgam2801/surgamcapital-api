// Runs the normal server on the mock database:
//   npm run dev:mock              fills the database the first time, then starts
//   npm run dev:mock -- --hold    also keeps the pending and processing orders as they are
//   npm run mock:reset            clears the database and fills it again, without starting
// `npm run dev` reads none of this and keeps using the real database.
import "dotenv/config";
import { loadConfig } from "../api/config";
import { openDb } from "../api/db";
import { MOCK_PASSWORD } from "./client";
import { clearAll, mockEnv } from "./database";
import { LOGINS, seed, seededAt } from "./seed";

const log = (line: string) => console.log(`[mock] ${line}`);

async function main() {
  const reset = process.argv.includes("--reset");
  Object.assign(process.env, mockEnv(process.env)); // before the server reads its settings
  const config = loadConfig();
  const { db, prepare, close } = openDb(config.databaseUrl);
  try {
    await prepare();
    if (reset) await clearAll(db);
    const started = Date.now();
    if (await seed(config, db, { log })) log(`done in ${Math.round((Date.now() - started) / 1000)} s`);
    else log(`using the mock data made on ${(await seededAt(db))!.toISOString().slice(0, 10)}. For fresh data, stop and run: npm run mock:reset`);
  } finally {
    await close();
  }
  log(`every password is ${MOCK_PASSWORD} and every code is ${config.fixedOtp}`);
  for (const [name, what] of LOGINS) log(`  ${name.padEnd(13)} ${what}`);
  if (reset) process.exit(0);
  if (process.argv.includes("--hold")) process.env.RUN_JOBS = "false";
  await import("../_core/index");
}

main().catch((err: Error) => {
  console.error(`[mock] ${err.message}`);
  process.exit(1);
});
