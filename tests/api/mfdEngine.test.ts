// The behaviour-based questionnaire (version 2) and the goal proposal built from it.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { draftProposal, limitsFor, linesOf, monthlySip, portfolioReturnPct } from "../../server/api/proposal";
import { runLocked } from "../../server/api/jobs";
import { PSYCHOMETRIC_VERSION } from "../../server/api/riskQuestionnaireV2";
import { activateVersion, activeRules, addDraft, assess, loadRules, modelPortfolio, problems, type Answers, type ProposalRules, type Rules } from "../../server/api/riskRules";
import { signUp, startApi, type Harness } from "./harness";

const V2: Rules = { ...PSYCHOMETRIC_VERSION, version: 2, status: "ACTIVE" };
const P: ProposalRules = PSYCHOMETRIC_VERSION.proposal!;
const CAPACITY = { age: 3, incomeStability: 3, dependants: 3, emergencyFund: 3, emiShare: 3, netWorthShare: 3 }; // 18
const TOLERANCE = { selfView: 3, sureOrChance: 3, coinToss: 3, yearRange: 3, regret: 3, objective: 3 }; // 18
const HELD = { sellPoint: 3, checkFrequency: 3, pastFall: 4, sipPause: 4, experience: 4 }; // held on in a fall
const answers = (over: Answers = {}): Answers => ({ ...CAPACITY, ...TOLERANCE, ...HELD, ...over });

describe("version 2 of the questionnaire", () => {
  it("is complete, translated and usable", () => {
    expect(problems(V2)).toEqual([]);
    expect(V2.questions.map((q) => q.section).join(",")).toBe([..."CCCCCC"].map(() => "CAPACITY").concat([..."TTTTTT"].map(() => "TOLERANCE"), [..."KKKKK"].map(() => "COMPOSURE")).join(","));
    for (const q of V2.questions) for (const t of [q.text, ...q.options.map((o) => o.text)]) expect(t.hi && t.mr).toBeTruthy();
  });

  it("passes composure for someone who held on in a past fall", () => {
    expect(assess(V2, answers())).toMatchObject({ capacityScore: 18, toleranceScore: 18, tier: "MODERATELY_AGGRESSIVE", composure: "PASSED", sayDoGap: false });
  });

  it("calls someone with nothing to judge by untested, and selling in a fall not passed", () => {
    expect(assess(V2, answers({ pastFall: 1, experience: 1 })).composure).toBe("UNTESTED"); // "not investing then"
    expect(assess(V2, answers({ pastFall: 2 })).composure).toBe("NOT_PASSED"); // sold most
    expect(assess(V2, answers({ sellPoint: 1 })).composure).toBe("NOT_PASSED"); // would sell at -10%
    // Evidence of selling outweighs having no history.
    expect(assess(V2, answers({ pastFall: 2, experience: 1 })).composure).toBe("NOT_PASSED");
  });

  it("lowers the tier one step and flags it when stated tolerance runs well ahead of behaviour", () => {
    // Says Moderately aggressive (18), but sold most in a fall: supports only Conservative.
    expect(assess(V2, answers({ pastFall: 2 }))).toMatchObject({ tier: "MODERATE", sayDoGap: true });
    // Untested supports Moderate, one step below: no gap.
    expect(assess(V2, answers({ pastFall: 1 }))).toMatchObject({ tier: "MODERATELY_AGGRESSIVE", sayDoGap: false });
    // Capacity still caps everything.
    const poor = { age: 1, incomeStability: 1, dependants: 1, emergencyFund: 1, emiShare: 1, netWorthShare: 1 };
    expect(assess(V2, answers({ ...poor, pastFall: 2 }))).toMatchObject({ tier: "CONSERVATIVE", sayDoGap: true });
  });

  it("gives Growth only to those who passed composure, where the plan says so", () => {
    expect(modelPortfolio(V2, "MODERATE", 10, "PASSED")).toBe("GROWTH");
    expect(modelPortfolio(V2, "MODERATE", 10, "UNTESTED")).toBe("GROWTH_LITE");
    expect(modelPortfolio(V2, "MODERATELY_AGGRESSIVE", 6, "NOT_PASSED")).toBe("GROWTH_LITE");
    expect(modelPortfolio(V2, "AGGRESSIVE", 6, "PASSED")).toBe("GROWTH");
    expect(modelPortfolio(V2, "AGGRESSIVE", 10, "UNTESTED")).toBe("GROWTH");
    expect(modelPortfolio(V2, "CONSERVATIVE", 30, "PASSED")).toBe("RETIREE");
    expect([1, 4].map((y) => modelPortfolio(V2, "AGGRESSIVE", y, "PASSED"))).toEqual(["SHORT_TERM_GOAL", "RETIREE"]);
  });

  it("refuses a pass minimum that no answer reaches, or outside COMPOSURE", () => {
    const r: Rules = structuredClone(V2);
    r.questions.find((q) => q.code === "pastFall")!.passMinPoints = 9;
    r.questions[0].passMinPoints = 2;
    expect(problems(r)).toEqual(["Question pastFall: no answer reaches its pass minimum of 9.", "Question age: only COMPOSURE questions may have a pass minimum."]);
  });
});

describe("the goal proposal", () => {
  it("has the workbook's weights and expected returns", () => {
    for (const portfolio of ["GROWTH", "GROWTH_LITE", "RETIREE", "SHORT_TERM_GOAL"] as const) expect(linesOf(P, portfolio).reduce((n, l) => n + l.weightPct, 0)).toBe(100);
    expect([portfolioReturnPct(P, "GROWTH"), portfolioReturnPct(P, "GROWTH_LITE"), portfolioReturnPct(P, "RETIREE"), portfolioReturnPct(P, "SHORT_TERM_GOAL")]).toEqual([9.3, 8.9, 7.53, 6]);
  });

  it("sizes the SIP as the workbook does", () => {
    // SIP_Calculator: ₹8 lakh today at 6% inflation for 5 years, Retiree portfolio (7.525%).
    const target = 800_000 * Math.pow(1.06, 5);
    expect(Math.round(monthlySip(target, 7.525, 5) / 100) * 100).toBe(14_800);
    expect(monthlySip(120_000, 0, 1)).toBe(10_000);
  });

  it("gives a SIP range, a category split and checks that pass for every portfolio it names", () => {
    const p = draftProposal({ rules: P, portfolio: "GROWTH", tier: "MODERATE", composure: "PASSED", years: 10, targetAmount: 2_000_000, savedAmount: 100_000 });
    expect(p.sip.lowReturnCase).toBeGreaterThan(p.sip.expected);
    expect(p.sip.expected).toBeGreaterThan(p.sip.highReturnCase);
    expect(p.lines.map((l) => l.category)).toEqual(["Large Cap", "Flexi Cap", "Mid Cap", "Small Cap", "Short Duration"]);
    expect(p.checks.every((c) => c.passed)).toBe(true);
    for (const tier of ["CONSERVATIVE", "MODERATE", "MODERATELY_AGGRESSIVE", "AGGRESSIVE"] as const)
      for (const composure of ["PASSED", "NOT_PASSED", "UNTESTED"] as const)
        for (const years of [1, 4, 6, 10]) {
          const portfolio = modelPortfolio(V2, tier, years, composure);
          const d = draftProposal({ rules: P, portfolio, tier, composure, years, targetAmount: 1_000_000, savedAmount: 0 });
          expect(d.checks.filter((c) => !c.passed), `${tier} ${composure} ${years}y ${portfolio}`).toEqual([]);
        }
  });

  it("fails the check when a portfolio is too risky for the profile", () => {
    const d = draftProposal({ rules: P, portfolio: "GROWTH", tier: "MODERATE", composure: "UNTESTED", years: 10, targetAmount: 1_000_000, savedAmount: 0 });
    expect(d.checks.filter((c) => !c.passed).map((c) => c.code)).toEqual(["HIGH_RISK_SHARE", "MID_SMALL_SHARE"]);
    expect(limitsFor(P, "CONSERVATIVE", "PASSED")).toEqual({ highRiskPct: 40, midSmallPct: 0 });
  });

  it("keeps the lines on the total, and never rounds a needed SIP down to nothing", () => {
    const d = draftProposal({ rules: P, portfolio: "GROWTH", tier: "MODERATE", composure: "PASSED", years: 10, targetAmount: 2_000_000, savedAmount: 100_000 });
    expect(d.lines.reduce((n, l) => n + l.monthlySip, 0)).toBe(d.sip.expected);
    const tiny = draftProposal({ rules: P, portfolio: "RETIREE", tier: "CONSERVATIVE", composure: "PASSED", years: 5, targetAmount: 100_000, savedAmount: 69_500 });
    expect(tiny.sip.expected).toBe(100);
  });

  it("refuses a version whose mixes or limits are incomplete", () => {
    const bad = (change: (p: ProposalRules) => void) => {
      const p: ProposalRules = JSON.parse(JSON.stringify(P));
      change(p);
      return problems({ ...V2, proposal: p });
    };
    expect(bad((p) => (p.lines.find((l) => l.portfolio === "GROWTH")!.weightPct = 31))).toEqual(["The weights of GROWTH must add up to 100."]);
    expect(bad((p) => (p.returns = p.returns.filter((r) => r.assetClass !== "Debt")))).toHaveLength(4); // Short Duration in three portfolios, Corporate Bond in one
    expect(bad((p) => (p.limits = p.limits.filter((l) => !(l.tier === "AGGRESSIVE" && l.composurePassed))))).toEqual(["There must be exactly one riskometer limit for AGGRESSIVE with composure passed."]);
    expect(bad((p) => (p.lines.find((l) => l.category === "Mid Cap")!.highRisk = false)).length).toBeGreaterThan(0);
  });

  it("needs no SIP once savings already cover the goal", () => {
    expect(draftProposal({ rules: P, portfolio: "RETIREE", tier: "CONSERVATIVE", composure: "PASSED", years: 5, targetAmount: 100_000, savedAmount: 100_000 }).sip.expected).toBe(0);
  });
});

describe("over the API", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApi();
    await activeRules(h.deps.db);
    await activateVersion(h.deps.db, await addDraft(h.deps.db, PSYCHOMETRIC_VERSION), "Asha Rao", new Date("2026-12-12T06:00:00Z"));
  });
  afterAll(() => h.close());
  beforeEach(() => h.setNow("2026-12-12T06:00:00Z"));
  const PATH = "/investors/me/risk-profile";

  it("serves three sections, saves composure and explains it", async () => {
    const { token } = await signUp(h);
    const q = (await h.call("GET", `${PATH}/questions?lang=mr`, { token })).body.data;
    expect([q.version, q.sections.map((s: any) => [s.code, s.questions.length])]).toEqual([2, [["CAPACITY", 6], ["TOLERANCE", 6], ["COMPOSURE", 5]]]);
    const saved = await h.call("POST", PATH, { token, body: { version: 2, answers: answers({ pastFall: 2 }) } });
    expect(saved.status).toBe(201);
    expect(saved.body.data.profile).toMatchObject({ tier: "MODERATE", composure: { status: "NOT_PASSED", score: 13 }, sayDoGap: true });
  });

  it("lets a scheduled run fail loudly, while a server's own timer only logs", async () => {
    const boom = async () => {
      throw new Error("boom");
    };
    await expect(runLocked(h.deps, "t-quiet", boom)).resolves.toBe(true);
    await expect(runLocked(h.deps, "t-loud", boom, 60_000, true)).rejects.toThrow("boom");
  });

  it("keeps the mixes and limits in the database with the version", async () => {
    const stored = (await loadRules(h.deps.db, 2))!;
    expect(stored.proposal).toMatchObject({ rangePct: 2 });
    expect(stored.proposal!.lines).toHaveLength(P.lines.length);
    expect(stored.proposal!.limits).toHaveLength(8);
    expect(problems(stored)).toEqual([]);
  });

  it("drafts a proposal for a goal, and asks for a profile first", async () => {
    const { token } = await signUp(h);
    const goal = (await h.call("POST", "/goals", { token, body: { name: "Retirement", targetYear: 2040, targetAmount: 5_000_000 } })).body.data;
    const none = await h.call("GET", `/goals/${goal.id}/proposal`, { token });
    expect([none.status, none.body.error?.code]).toEqual([409, "RISK_PROFILE_NEEDED"]);

    await h.call("POST", PATH, { token, body: { version: 2, answers: answers({ pastFall: 1, experience: 1 }) } }); // untested
    const p = (await h.call("GET", `/goals/${goal.id}/proposal`, { token })).body.data;
    expect(p).toMatchObject({ goalName: "Retirement", years: 14, tier: "MODERATELY_AGGRESSIVE", composure: "UNTESTED", portfolio: "GROWTH", expectedReturnPct: 9.3, talkFirst: [] });
    expect(p.sip.expected).toBe(Math.round(monthlySip(5_000_000, 9.3, 14) / 100) * 100);
    expect(p.checks.every((c: any) => c.passed)).toBe(true);
    expect(p.note).toMatch(/market risks/);

    const other = await signUp(h);
    expect((await h.call("GET", `/goals/${goal.id}/proposal`, { token: other.token })).status).toBe(404);
  });
});
