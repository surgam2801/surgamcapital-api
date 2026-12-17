// Quarterly fund review, from the command line:
//   npm run shelf -- score                              scores every fund from live data, saves a draft
//   npm run shelf -- facts funds.csv --as-of 2026-11-30 loads the numbers that have no live source
//   npm run shelf -- approve 3 --by "Full Name"         signs off draft 3
//   npm run shelf -- show                               the shelf in use
//   npm run shelf -- score funds.csv                    scores a sheet instead of live data
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./api/config";
import { openDb } from "./api/db";
import { byCategory, concerns, coverage, parseSheet, splitFailures, type Scored } from "./api/fundScore";
import { liveFunds } from "./api/liveFunds";
import { approvedShelf, approveShelf, draftShelf, importFacts } from "./api/shelf";

const USAGE = 'Use: score, score <file>, facts <file> --as-of YYYY-MM-DD, approve <draft number> --by "Full Name", or show.';

const sheet = (file: string) => parseSheet(fs.readFileSync(file, "utf8"));

function line(f: Scored): string {
  const { failures, missing } = splitFailures(f.failures);
  const known = coverage(f.model, f.percentiles);
  const notes = [failures.length && `fails: ${failures.join("; ")}`, missing.length && `missing: ${missing.join(", ")}`, f.score !== null && known < 100 && `${known}% of the score`].filter(Boolean);
  return `  ${f.onShelf ? "SHELF" : "     "} ${(f.score?.toFixed(1) ?? "-").padStart(5)}  ${f.name}${notes.length ? `  (${notes.join(" | ")})` : ""}`;
}

async function main([command, target, flag, value]: string[]) {
  const { db, close } = openDb(loadConfig().databaseUrl);
  const ctx = { db, now: () => new Date() };
  try {
    if (command === "score") {
      const { funds, sourceName } = target ? { funds: sheet(target), sourceName: path.basename(target) } : await liveFunds(ctx, console.log);
      const { reviewId, scored } = await draftShelf(ctx, funds, sourceName);
      for (const { category, funds: peers } of byCategory(scored)) console.log(`\n${category}\n${peers.map(line).join("\n")}`);
      const notes = concerns(scored);
      if (notes.length) console.log(`\nCheck before signing off:\n${notes.map((n) => `  - ${n}`).join("\n")}`);
      console.log(`\n${sourceName}\nSaved as draft ${reviewId}. To sign it off: npm run shelf -- approve ${reviewId} --by "Full Name"`);
    } else if (command === "facts" && target && flag === "--as-of" && value) {
      console.log(`Saved the facts of ${await importFacts(ctx, sheet(target), path.basename(target), value)} funds. Run "npm run shelf -- score" to use them.`);
    } else if (command === "approve" && /^\d{1,9}$/.test(target ?? "") && flag === "--by" && value) {
      const { validTo, funds } = await approveShelf(ctx, Number(target), value);
      console.log(`Approved: ${funds} funds, until ${validTo}.`);
    } else if (command === "show") {
      const shelf = await approvedShelf(ctx);
      if (!shelf.length) console.log("No approved shelf is in use, so nothing may be recommended.");
      for (const f of shelf) console.log(`${f.category} #${f.rank}  ${f.fundName} (${f.amfiCode})  ${f.score.toFixed(1)}`);
    } else throw new Error(USAGE);
  } finally {
    await close();
  }
}

main(process.argv.slice(2)).then(
  () => process.exit(0),
  (err: Error) => {
    console.error(err.message);
    process.exit(1);
  },
);
