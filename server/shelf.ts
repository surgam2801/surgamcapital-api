// Quarterly fund review, from the command line:
//   npm run shelf -- score                              scores every fund from live data, saves a draft
//   npm run shelf -- facts funds.csv --as-of 2026-11-30 loads the numbers that have no live source
//   npm run shelf -- facts sample                       made-up numbers instead, on the local database only
//   npm run shelf -- facts remove-sample                takes the made-up numbers out again
//   npm run shelf -- approve 3 --by "Full Name"         signs off draft 3
//   npm run shelf -- show                               the shelf in use
//   npm run shelf -- score funds.csv                    scores a sheet instead of live data
// The scoring rules (weights, filters, categories, benchmarks, shelf size...) live in the
// fund_scoring_* tables. To change them:
//   npm run shelf -- rules list                         every version and which one is in use
//   npm run shelf -- rules show [version]               a version in full (default: the one in use)
//   npm run shelf -- rules copy [version]               a new draft, copied from a version (default: the one in use)
//   ...edit the draft's rows in the database...
//   npm run shelf -- rules check <version>              what would stop a draft being activated
//   npm run shelf -- rules activate <version> --by "Full Name"
//   npm run shelf -- rules delete <version>             removes an unwanted draft
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./api/config";
import { openDb, type Db } from "./api/db";
import { byCategory, concerns, coverage, LABEL, parseSheet, splitFailures, type Model, type Scored, type ScoringRules } from "./api/fundScore";
import { liveFunds } from "./api/liveFunds";
import { activateScoringRules, activeScoringRules, copyScoringRules, deleteScoringDraft, loadScoringRules, scoringProblems, scoringVersions } from "./api/scoringRules";
import { approvedShelf, approveShelf, draftShelf, importFacts } from "./api/shelf";
import { loadSampleFacts, removeSampleFacts } from "./mock/fundFacts";

const USAGE = 'Use: score, score <file>, facts <file> --as-of YYYY-MM-DD, facts sample, facts remove-sample, approve <draft number> --by "Full Name", show, or rules (list, show, copy, check, activate, delete).';
const RULES_USAGE = 'Use: rules list, rules show [version], rules copy [version], rules check <version>, rules activate <version> --by "Full Name", or rules delete <version>.';
const number = (s: string | undefined) => (/^\d{1,9}$/.test(s ?? "") ? Number(s) : undefined);

const sheet = (file: string) => parseSheet(fs.readFileSync(file, "utf8"));

function line(rules: ScoringRules, f: Scored): string {
  const { failures, missing } = splitFailures(f.failures);
  const known = coverage(rules, f.model, f.percentiles);
  const notes = [failures.length && `fails: ${failures.join("; ")}`, missing.length && `missing: ${missing.join(", ")}`, f.score !== null && known < 100 && `${known}% of the score`].filter(Boolean);
  return `  ${f.onShelf ? "SHELF" : "     "} ${(f.score?.toFixed(1) ?? "-").padStart(5)}  ${f.name}${notes.length ? `  (${notes.join(" | ")})` : ""}`;
}

function printRules(r: ScoringRules) {
  const opt = (v: number | null, text: (v: number) => string) => (v === null ? "none" : text(v));
  console.log(`Version ${r.version} (${r.status.toLowerCase()})${r.note ? `: ${r.note}` : ""}`);
  console.log(`  Shelf: up to ${r.shelfSize} funds a category, minimum score ${opt(r.minShelfScore, String)}, signed-off shelf lasts ${r.shelfValidMonths} months`);
  console.log(`  A score needs ${r.minCoverage}% of the weight to have real numbers. TER filter: ${opt(r.cheapestTerPct, (v) => `cheapest ${v}% of the category`)}`);
  console.log(`  Numbers from fund_facts are used for ${r.factsMaxAgeDays} days. Risk-free rate: fund ${r.riskFreeAmfiCode}`);
  for (const model of ["EQUITY", "DEBT"] as Model[]) {
    console.log(`\n${model}`);
    console.log(`  Weights:  ${r.factors.filter((f) => f.model === model).map((f) => `${LABEL[f.measure] ?? f.measure} ${f.weight}${f.lowerIsBetter ? " (lower is better)" : ""}`).join(", ")}`);
    console.log(`  Filters:  ${r.filters.filter((f) => f.model === model).map((f) => `${LABEL[f.measure] ?? f.measure} at least ${f.minValue}`).join(", ")}`);
    console.log(`  Categories:`);
    for (const c of r.categories.filter((x) => x.model === model)) {
      const mix = c.benchmark ? `  benchmark ${Object.entries(c.benchmark).map(([code, share]) => `${code} ${share * 100}%`).join(" + ")}` : "";
      console.log(`    ${c.category}${mix}`);
    }
  }
  console.log("\nIndex stand-ins (used while benchmark_index_values has no values)");
  for (const i of r.indices) console.log(`  ${i.code.padEnd(24)} ${i.standInAmfiCode}  ${i.standInName}`);
}

async function rulesCommand(db: Db, [command, target, flag, value]: string[]) {
  const version = number(target);
  if (command === "list") {
    await activeScoringRules(db); // writes the first version into a new database
    for (const v of await scoringVersions(db)) {
      const who = v.approvedBy ? `, approved by ${v.approvedBy} on ${v.activatedAt?.toISOString().slice(0, 10)}` : "";
      console.log(`  ${String(v.version).padStart(3)}  ${v.status.padEnd(7)} ${v.note ?? ""}${who}`);
    }
  } else if (command === "show" && (target === undefined || version)) {
    const rules = version ? await loadScoringRules(db, version) : await activeScoringRules(db);
    if (!rules) throw new Error(`There is no version ${target}.`);
    printRules(rules);
  } else if (command === "copy" && (target === undefined || version)) {
    const made = await copyScoringRules(db, version);
    console.log(`Made draft version ${made}. Edit its rows (version = ${made}) in fund_scoring_versions, fund_scoring_factors, fund_scoring_filters, fund_scoring_categories and fund_scoring_indices, then: npm run shelf -- rules check ${made}`);
  } else if (command === "check" && version) {
    const rules = await loadScoringRules(db, version);
    if (!rules) throw new Error(`There is no version ${version}.`);
    const found = scoringProblems(rules);
    if (found.length) console.log(`Version ${version} has problems:\n${found.map((p) => `  - ${p}`).join("\n")}`);
    else if (rules.status !== "DRAFT") console.log(`Version ${version} has no problems. It is ${rules.status.toLowerCase()}.`);
    else console.log(`Version ${version} is ready. To put it in use: npm run shelf -- rules activate ${version} --by "Full Name"`);
    if (found.length) process.exitCode = 1;
  } else if (command === "activate" && version && flag === "--by" && value) {
    await activateScoringRules(db, version, value, new Date());
    console.log(`Version ${version} is now in use. Score again to make a draft under it: npm run shelf -- score (the weekly job does this by itself).`);
  } else if (command === "delete" && version) {
    await deleteScoringDraft(db, version);
    console.log(`Deleted draft ${version}.`);
  } else throw new Error(RULES_USAGE);
}

async function main([command, target, flag, value, ...rest]: string[]) {
  const { databaseUrl } = loadConfig();
  const { db, close } = openDb(databaseUrl);
  const ctx = { db, now: () => new Date() };
  try {
    if (command === "rules") await rulesCommand(db, [target, flag, value, ...rest]);
    else if (command === "score") {
      const rules = await activeScoringRules(db);
      const { funds, sourceName } = target ? { funds: sheet(target), sourceName: path.basename(target) } : await liveFunds(ctx, rules, console.log);
      const { reviewId, scored } = await draftShelf(ctx, funds, sourceName, rules);
      for (const { category, funds: peers } of byCategory(scored)) console.log(`\n${category}\n${peers.map((f) => line(rules, f)).join("\n")}`);
      const notes = concerns(rules, scored);
      if (notes.length) console.log(`\nCheck before signing off:\n${notes.map((n) => `  - ${n}`).join("\n")}`);
      console.log(`\n${sourceName}\nScored under rules version ${rules.version}. Saved as draft ${reviewId}. To sign it off: npm run shelf -- approve ${reviewId} --by "Full Name"`);
    } else if (command === "facts" && target === "sample" && !flag) {
      console.log(`Saved MADE-UP facts for ${await loadSampleFacts(ctx, databaseUrl)} funds, for development only. Run "npm run shelf -- score" to use them.`);
    } else if (command === "facts" && target === "remove-sample" && !flag) {
      console.log(`Removed the made-up facts of ${await removeSampleFacts(ctx, databaseUrl)} funds. Score again so no draft uses them.`);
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
  () => process.exit(),
  (err: Error) => {
    console.error(err.message);
    process.exit(1);
  },
);
