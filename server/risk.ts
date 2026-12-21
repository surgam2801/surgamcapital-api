// The risk questionnaire, from the command line. Questions, answers, points, tier bands and model
// portfolios live in the risk_* tables. To change any of them:
//   npm run risk -- list                                  every version and which one is in use
//   npm run risk -- show [version]                        a version in full (default: the one in use)
//   npm run risk -- copy [version]                        a new draft, copied from a version (default: the one in use)
//   ...edit the draft's rows in the database...
//   npm run risk -- check <version>                       what would stop a draft being activated
//   npm run risk -- activate <version> --by "Full Name"   puts a draft in use; new profiles use it
//   npm run risk -- delete <version>                      removes an unwanted draft
//   npm run risk -- add-v2                                adds the behaviour-based version 2 as a draft
// A version that has been in use is never edited or removed: saved profiles are explained by it.
import "dotenv/config";
import { loadConfig } from "./api/config";
import { openDb } from "./api/db";
import { PSYCHOMETRIC_VERSION } from "./api/riskQuestionnaireV2";
import { activateVersion, activeRules, addDraft, ALL_SECTIONS, copyVersion, deleteDraft, loadRules, problems, sectionRange, TIERS, versions, type Rules } from "./api/riskRules";

const USAGE = 'Use: list, show [version], copy [version], add-v2, check <version>, activate <version> --by "Full Name", or delete <version>.';
const number = (s: string | undefined) => (/^\d{1,9}$/.test(s ?? "") ? Number(s) : undefined);

function print(r: Rules) {
  console.log(`Version ${r.version} (${r.status.toLowerCase()})${r.note ? `: ${r.note}` : ""}. A profile lasts ${r.validMonths} months.`);
  for (const section of ALL_SECTIONS.filter((s) => r.questions.some((q) => q.section === s))) {
    const [low, high] = sectionRange(r, section);
    console.log(`\n${section} (total ${low} to ${high})`);
    for (const q of r.questions.filter((x) => x.section === section)) {
      console.log(`  ${q.position}. ${q.code}: ${q.text.en}${q.passMinPoints != null ? `  [pass: ${q.passMinPoints}+ pts]` : ""}${q.text.hi && q.text.mr ? "" : "  [translation missing]"}`);
      for (const o of q.options) console.log(`       ${o.number}) ${o.points} pts  ${o.text.en}${o.text.hi && o.text.mr ? "" : "  [translation missing]"}`);
    }
  }
  console.log("\nTier bands (the lower section total decides)");
  for (const b of [...r.bands].sort((a, b) => a.minScore - b.minScore)) console.log(`  ${String(b.minScore).padStart(3)} to ${String(b.maxScore).padEnd(3)} ${b.tier}`);
  console.log("\nModel portfolios by years left to the goal");
  for (const tier of TIERS) {
    const rows = r.portfolios.filter((p) => p.tier === tier).sort((a, b) => a.fromYears - b.fromYears);
    console.log(`  ${tier.padEnd(22)} ${rows.map((p) => `${p.fromYears}${p.toYears === null ? "+" : `-${p.toYears}`}: ${p.portfolio}${p.withoutComposure ? ` (else ${p.withoutComposure})` : ""}`).join(" | ")}`);
  }
}

async function main([command, target, flag, value]: string[]) {
  const { db, close } = openDb(loadConfig().databaseUrl);
  try {
    const version = number(target);
    if (command === "list") {
      await activeRules(db); // writes the first version into a new database
      for (const v of await versions(db)) {
        const who = v.approvedBy ? `, approved by ${v.approvedBy} on ${v.activatedAt?.toISOString().slice(0, 10)}` : "";
        console.log(`  ${String(v.version).padStart(3)}  ${v.status.padEnd(7)} ${v.note ?? ""}${who}`);
      }
    } else if (command === "show" && (target === undefined || version)) {
      const rules = version ? await loadRules(db, version) : await activeRules(db);
      if (!rules) throw new Error(`There is no version ${target}.`);
      print(rules);
    } else if (command === "copy" && (target === undefined || version)) {
      const made = await copyVersion(db, version);
      console.log(`Made draft version ${made}. Edit its rows (version = ${made}) in risk_questionnaires, risk_questions, risk_answer_options, risk_tier_bands and risk_model_portfolios, then: npm run risk -- check ${made}`);
    } else if (command === "check" && version) {
      const rules = await loadRules(db, version);
      if (!rules) throw new Error(`There is no version ${version}.`);
      const found = problems(rules);
      if (found.length) console.log(`Version ${version} has problems:\n${found.map((p) => `  - ${p}`).join("\n")}`);
      else if (rules.status !== "DRAFT") console.log(`Version ${version} has no problems. It is ${rules.status.toLowerCase()}.`);
      else console.log(`Version ${version} is ready. To put it in use: npm run risk -- activate ${version} --by "Full Name"`);
      if (found.length) process.exitCode = 1;
    } else if (command === "activate" && version && flag === "--by" && value) {
      await activateVersion(db, version, value, new Date());
      console.log(`Version ${version} is now in use. New profiles use it; saved profiles keep the version they were answered under.`);
    } else if (command === "add-v2") {
      await activeRules(db); // a new database gets version 1 first, so numbers stay in order
      const made = await addDraft(db, PSYCHOMETRIC_VERSION);
      console.log(`Added the behaviour-based questionnaire as draft version ${made}. Review it (npm run risk -- show ${made}), then: npm run risk -- activate ${made} --by "Full Name"`);
    } else if (command === "delete" && version) {
      await deleteDraft(db, version);
      console.log(`Deleted draft ${version}.`);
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
