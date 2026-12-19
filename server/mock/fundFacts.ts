// Made-up fund facts, for development only. No free source publishes manager tenure, top-10 weight,
// credit quality or duration gap, so until a sheet or a data provider fills fund_facts, these let the
// scoring be tried from start to finish. They go through the same import as a real sheet, and their
// source name starts with SAMPLE_FACTS so every draft made with them says so.
import { desc, eq, like } from "drizzle-orm";
import { fundFacts, fundScores, shelfReviews } from "../../drizzle/schema";
import { istDate } from "../api/dates";
import type { Deps } from "../api/deps";
import { categoryKey, categoryRule, type Fund } from "../api/fundScore";
import { LIVE_SOURCE, SAMPLE_FACTS } from "../api/liveFunds";
import { activeScoringRules } from "../api/scoringRules";
import { importFacts } from "../api/shelf";


/** The same fund always gets the same numbers, so drafts can be compared. */
function randomFor(code: string) {
  let h = 2166136261;
  for (const c of code) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const between = (r: () => number, low: number, high: number) => Math.round((low + r() * (high - low)) * 10) / 10;

// Ranges that look like real funds of each kind: the share of the ten biggest holdings, and the share
// held in AAA-rated or government paper.
const byCategory = (ranges: [string, [number, number]][]) => new Map(ranges.map(([c, r]) => [categoryKey(c), r]));
const TOP10 = byCategory([
  ["Large Cap Fund", [45, 65]],
  ["Focused Fund", [50, 75]],
  ["Mid Cap Fund", [25, 40]],
  ["Small Cap Fund", [15, 30]],
  ["Gilt Fund", [70, 100]],
  ["10-year Constant Maturity Gilt Fund", [85, 100]],
]);
const CREDIT = byCategory([
  ["Overnight Fund", [98, 100]],
  ["Liquid Fund", [95, 100]],
  ["Money Market Fund", [92, 100]],
  ["Gilt Fund", [100, 100]],
  ["10-year Constant Maturity Gilt Fund", [100, 100]],
  ["Banking and PSU Fund", [90, 100]],
  ["Corporate Bond Fund", [85, 100]],
  ["Credit Risk Fund", [20, 50]],
]);

/** Facts for each fund, in the shape a facts sheet gives them. */
export function sampleFacts(funds: Pick<Fund, "name" | "category" | "amfiCode">[], model: (category: string) => "EQUITY" | "DEBT" | undefined): Fund[] {
  return funds.flatMap((f) => {
    const m = model(f.category);
    if (!f.amfiCode || !m) return [];
    const r = randomFor(f.amfiCode);
    const k = categoryKey(f.category);
    const [lowTop, highTop] = TOP10.get(k) ?? (m === "EQUITY" ? [35, 60] : [30, 65]);
    const [lowCredit, highCredit] = CREDIT.get(k) ?? [70, 100];
    return [
      {
        name: f.name,
        category: f.category,
        amfiCode: f.amfiCode,
        // About one fund in five has had its manager for under two years.
        managerTenure: r() < 0.2 ? between(r, 0.3, 1.9) : between(r, 2, 14),
        top10Weight: between(r, lowTop, highTop),
        creditQuality: m === "DEBT" ? between(r, lowCredit, highCredit) : null,
        durationGap: m === "DEBT" ? (r() < 0.8 ? 0 : between(r, 0.1, 0.8)) : null,
        styleDrift: r() < 0.1,
      } as Fund,
    ];
  });
}

type Context = Pick<Deps, "db" | "now">;

/** Made-up facts may only go into a local SQLite database, never into a shared or production one. */
function onlyLocal(databaseUrl: string) {
  if (!databaseUrl.startsWith("sqlite:")) throw new Error("Sample facts are for the local development database only.");
}

/** Gives every fund of the newest live draft made-up facts, dated today. Returns how many. */
export async function loadSampleFacts(ctx: Context, databaseUrl: string): Promise<number> {
  onlyLocal(databaseUrl);
  const [review] = await ctx.db.select({ id: shelfReviews.id }).from(shelfReviews).where(like(shelfReviews.sourceName, `${LIVE_SOURCE}%`)).orderBy(desc(shelfReviews.id)).limit(1);
  if (!review) throw new Error('There is no live draft yet to take the funds from. First run: npm run shelf -- score');
  const rows = await ctx.db.select({ name: fundScores.fundName, category: fundScores.category, amfiCode: fundScores.amfiCode }).from(fundScores).where(eq(fundScores.reviewId, review.id));
  const rules = await activeScoringRules(ctx.db);
  const funds = sampleFacts(rows, (c) => categoryRule(rules, c)?.model);
  return importFacts(ctx, funds, SAMPLE_FACTS, istDate(ctx.now()));
}

/** Takes the made-up facts out again, and leaves facts from a real sheet or provider alone. */
export async function removeSampleFacts(ctx: Context, databaseUrl: string): Promise<number> {
  onlyLocal(databaseUrl);
  const rows = await ctx.db.select({ code: fundFacts.amfiCode }).from(fundFacts).where(like(fundFacts.sourceName, `${SAMPLE_FACTS}%`));
  await ctx.db.delete(fundFacts).where(like(fundFacts.sourceName, `${SAMPLE_FACTS}%`));
  return rows.length;
}
