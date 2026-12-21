// The investor's risk profile.
//   GET  /investors/me/risk-profile/questions?lang=hi   the questionnaire in use, without the points
//   GET  /investors/me/risk-profile                     the newest profile, or null
//   POST /investors/me/risk-profile                     { version, answers: { age: 2, ... } }
// The questions and rules are data (riskRules.ts). A profile is always explained by the version it was
// answered under, so changing the rules never changes a saved profile.
import { asc, desc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { investmentGoals, riskProfiles } from "../../drizzle/schema";
import { audit } from "./audit";
import { me, requireAuth, type Identity } from "./auth";
import { addMonths, istDate, istMidnight } from "./dates";
import type { Deps } from "./deps";
import { openGoals } from "./goals";
import { ApiError, handle, parse } from "./http";
import { activeRules, ALL_SECTIONS, assess, modelPortfolio, rulesOf, say, tierFor, type Answers, type Language } from "./riskRules";

const langQuery = z.object({ lang: z.enum(["en", "hi", "mr"]).catch("en").default("en") });
const input = z.object({
  version: z.number().int().positive(),
  answers: z.record(z.string().max(32), z.number().int().min(1).max(99)),
});

async function questions(deps: Deps, language: Language) {
  const rules = await activeRules(deps.db);
  return {
    version: rules.version,
    validMonths: rules.validMonths,
    // COMPOSURE is there from version 2; apps show whatever sections come back, in this order.
    sections: ALL_SECTIONS.filter((code) => rules.questions.some((q) => q.section === code)).map((code) => ({
      code,
      questions: rules.questions
        .filter((q) => q.section === code)
        .map((q) => ({ code: q.code, text: say(q.text, language), answers: q.options.map((o) => ({ number: o.number, text: say(o.text, language) })) })),
    })),
  };
}

async function current(deps: Deps, id: Identity) {
  const [row] = await deps.db.select().from(riskProfiles).where(eq(riskProfiles.investorId, id.investorId)).orderBy(desc(riskProfiles.id)).limit(1);
  if (!row) return { profile: null };
  const rules = await rulesOf(deps.db, row.version);
  const goals = await deps.db.select().from(investmentGoals).where(openGoals(id.investorId)).orderBy(asc(investmentGoals.id));
  const year = Number(istDate(deps.now()).slice(0, 4));
  return {
    profile: {
      tier: row.tier,
      capacity: { score: row.capacityScore, tier: tierFor(rules, row.capacityScore) },
      tolerance: { score: row.toleranceScore, tier: tierFor(rules, row.toleranceScore) },
      // Null for profiles answered before version 2. sayDoGap: the tier was lowered one step because
      // the stated tolerance ran well ahead of past behaviour; an advisor should talk to the investor.
      composure: row.composure === null ? null : { score: row.composureScore, status: row.composure },
      sayDoGap: row.sayDoGap,
      version: row.version,
      assessedAt: row.createdAt.toISOString(),
      validUntil: istDate(row.expiresAt),
      expired: row.expiresAt <= deps.now(),
      goals: goals.map((g) => {
        const years = Math.max(0, g.targetYear - year);
        return { goalId: String(g.id), name: g.name, years, modelPortfolio: modelPortfolio(rules, row.tier, years, row.composure) };
      }),
    },
  };
}

async function save(deps: Deps, id: Identity, version: number, answers: Answers) {
  const rules = await activeRules(deps.db);
  if (version !== rules.version) throw new ApiError(409, "QUESTIONNAIRE_CHANGED", "The questions have changed. Please answer them again.");
  const result = assess(rules, answers);
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const [saved] = await tx.insert(riskProfiles).values({
      investorId: id.investorId,
      ...result,
      responsesJson: answers,
      version,
      expiresAt: istMidnight(addMonths(istDate(now), rules.validMonths)),
      createdAt: now,
    }).returning({ id: riskProfiles.id });
    await audit(tx, id, "RISK_PROFILE_SAVED", "RISK_PROFILE", saved.id, { ...result, version, answers });
  });
  return current(deps, id);
}

export function riskProfileRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/questions", handle((req) => questions(deps, parse(langQuery, req.query).lang)));
  r.get("/", handle((req) => current(deps, me(req))));
  r.post(
    "/",
    handle((req) => {
      const body = parse(input, req.body);
      return save(deps, me(req), body.version, body.answers);
    }, 201),
  );
  return r;
}
