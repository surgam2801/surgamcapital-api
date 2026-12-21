import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { assistantTopics, benchmarkIndexValues, contentItems, rateLimits, schemeBenchmarks, schemeCommissionRates, schemeRecommendations, schemeReturns, schemes } from "../../drizzle/schema";
import { refreshReturns, schemeRow } from "../../server/api/funds";
import { historyService } from "./fakeFunds";
import { signUp, startApi, type Harness } from "./harness";

vi.mock("../../server/mf/amfi", async () => (await import("./fakeFunds")).amfi);
vi.mock("../../server/mf/history", async () => (await import("./fakeFunds")).navs);

let h: Harness;
beforeAll(async () => {
  h = await startApi();
});
afterAll(() => h.close());
beforeEach(() => h.deps.db.delete(rateLimits) as unknown as Promise<void>);

const get = async (path: string) => (await h.call("GET", path)).body.data;
const ids = async (query: string) => (await get(`/mutual-funds/schemes?${query}`)).items.map((i: any) => i.id).sort();

describe("funds", () => {
  it("returns cards the app can read, with 1Y, 3Y and 5Y returns", async () => {
    const page = await get("/mutual-funds/schemes?search=alpha%20large&page=0&size=20&sortBy=schemeName&sortDirection=ASC");
    expect(page).toMatchObject({ page: 0, size: 20, totalElements: 2, totalPages: 1 });
    expect(page.items.map((i: any) => i.id)).toEqual(["1002", "1001"]); // "Large &" sorts before "Large Cap"
    page.items.reverse();
    expect(page.items[0]).toMatchObject({ id: "1001", amcName: "Alpha", category: "Equity Scheme - Large Cap Fund", categoryCode: "EQUITY_SCHEME_LARGE_CAP_FUND", assetClass: "Equity", planType: "REGULAR", optionType: "GROWTH", latestNav: 100, expenseRatio: null, riskometer: null, corePick: false, mockData: false });
    expect(page.items[0].oneYearReturn).toMatchObject({ period: "1Y", value: 33.33, status: "AVAILABLE" });
    const three = page.items[0].performance.find((m: any) => m.period === "3Y");
    expect(three).toMatchObject({ value: null, status: "UNAVAILABLE" }); // two years of data only
  });

  it("stores returns ahead of time, and only redoes those that are out of date", async () => {
    const at = async () => Object.fromEntries((await h.deps.db.select({ code: schemes.amfiCode, at: schemeReturns.updatedAt }).from(schemeReturns).innerJoin(schemes, eq(schemes.id, schemeReturns.schemeId))).map((r) => [r.code, r.at.toISOString()]));
    await refreshReturns(h.deps);
    const first = await at();
    const mine = eq(schemeReturns.schemeId, (await schemeRow(h.deps.db, "1004")).id);
    expect(Object.keys(first)).toHaveLength(7);
    h.setNow("2026-12-13T06:00:00Z");
    await h.deps.db.update(schemeReturns).set({ navDate: "2026-12-10", updatedAt: new Date(first["1004"]) }).where(mine);
    await refreshReturns(h.deps);
    const second = await at();
    // An outage must not wipe out returns we already have.
    historyService.down = true;
    h.setNow("2026-12-13T16:00:00Z");
    await h.deps.db.update(schemeReturns).set({ navDate: "2026-12-10", updatedAt: new Date(first["1004"]) }).where(mine);
    await refreshReturns(h.deps);
    historyService.down = false;
    const [kept] = await h.deps.db.select().from(schemeReturns).where(mine);
    expect(kept.navDate).toBe("2026-12-10");
    expect((kept.metricsJson as { period: string; value: number | null }[]).find((m) => m.period === "1Y")?.value).toBeGreaterThan(0);
    h.setNow("2026-12-12T06:00:00Z");
    expect(Object.keys(second).filter((c) => second[c] !== first[c])).toEqual(["1004"]);
  });

  it("filters the way the app asks", async () => {
    expect(await ids("subCategory=Large%20Cap")).toEqual(["1001"]);
    expect(await ids("subCategory=Large%20%26%20Mid%20Cap")).toEqual(["1002"]);
    expect(await ids("subCategory=Gold")).toEqual(["1006"]);
    expect(await ids("subCategory=ELSS")).toEqual(["1003"]);
    expect(await ids("subCategory=Index")).toEqual(["1005", "1007"]);
    expect(await ids("amcIds=BETA&categories=DEBT_SCHEME_LIQUID_FUND&categories=EQUITY_SCHEME_ELSS")).toEqual(["1003", "1004"]);
    const many = Array.from({ length: 40 }, (_, i) => `categories=X${i}`).join("&");
    expect(await ids(`${many}&categories=EQUITY_SCHEME_ELSS`)).toEqual(["1003"]);
    expect(await ids("planType=DIRECT")).toEqual([]);
    expect((await h.call("GET", "/mutual-funds/schemes?size=1000")).status).toBe(400);
  });

  it("lists categories and fund houses", async () => {
    expect(await get("/mutual-funds/amcs")).toEqual([{ code: "ALPHA", name: "Alpha" }, { code: "BETA", name: "Beta" }]);
    expect(await get("/mutual-funds/categories")).toContainEqual({ code: "EQUITY_SCHEME_ELSS", name: "Equity Scheme - ELSS", assetClass: "ELSS" });
  });

  it("adds curated details, and keeps the advisor's fields where the app looks", async () => {
    const row = await schemeRow(h.deps.db, "1001");
    await h.deps.db.update(schemes).set({ expenseRatio: "1.050", riskometerLevel: 6, minSipAmount: "500.00", exitLoad: "1% within a year" }).where(eq(schemes.id, row.id));
    await h.deps.db.insert(schemeBenchmarks).values({ schemeId: row.id, name: "Nifty 100", code: "N100" });
    await h.deps.db.insert(schemeRecommendations).values({ schemeId: row.id, note: "Steady large-cap core.", isCorePick: true, validFrom: "2026-01-01" });
    await h.deps.db.insert(schemeCommissionRates).values({ schemeId: row.id, trailPct: "0.500", effectiveFrom: "2026-01-01" });
    const d = await get("/mutual-funds/schemes/1001");
    expect(d.scheme).toMatchObject({ riskometer: "VERY_HIGH", expenseRatio: 1.05, corePick: true, advisorNote: "Steady large-cap core.", advisorServiceShare: "0.5% a year" });
    expect(d).toMatchObject({ benchmarkName: "Nifty 100", minimumSip: 500, exitLoad: "1% within a year", performance: expect.any(Array) });
    expect(await ids("riskLevel=VERY_HIGH")).toEqual(["1001"]);
    expect(await ids("maxExpenseRatio=1")).toEqual([]);
    expect((await get("/mutual-funds/featured")).items.map((i: any) => i.id)).toEqual(["1001"]);
  });

  it("returns NAV history with the benchmark on the fund's scale", async () => {
    await h.deps.db.insert(benchmarkIndexValues).values([{ benchmarkCode: "N100", valueOn: "2026-11-11", closeValue: "20000" }, { benchmarkCode: "N100", valueOn: "2026-12-11", closeValue: "22000" }]);
    const d = await get("/mutual-funds/schemes/1001/nav-history?fromDate=2026-11-11&toDate=2026-12-12&interval=DAILY");
    expect(d.points).toHaveLength(31);
    expect(d.benchmarkPoints[0].nav).toBeCloseTo(d.points[0].nav, 3);
    expect(d.benchmarkPoints[1].nav).toBeCloseTo(d.points[0].nav * 1.1, 3);
    expect((await get("/mutual-funds/schemes/1001/nav-history?fromDate=2026-11-11&interval=WEEKLY")).points.length).toBeLessThan(7);
    expect((await h.call("GET", "/mutual-funds/schemes/1001/nav-history?fromDate=yesterday")).status).toBe(400);
    expect((await h.call("GET", "/mutual-funds/schemes/nope")).status).toBe(404);
  });

  it("compares up to four funds", async () => {
    const r = await h.call("POST", "/mutual-funds/schemes/compare", { body: { schemeIds: ["1001", "1004"] } });
    expect(r.body.data.schemes.map((s: any) => s.scheme.id)).toEqual(["1001", "1004"]);
    expect(r.body.data.comparisonWarnings).toHaveLength(1);
    expect((await h.call("POST", "/mutual-funds/schemes/compare", { body: { schemeIds: ["1", "2", "3", "4", "5"] } })).status).toBe(400);
  });

  it("keeps a private watchlist that is safe to repeat", async () => {
    const a = await signUp(h, "watch1");
    const b = await signUp(h, "watch2");
    const path = "/investors/me/watchlist";
    for (let i = 0; i < 2; i++) expect((await h.call("POST", `${path}/1004`, { token: a.token })).status).toBe(200);
    expect((await h.call("GET", path, { token: a.token })).body.data.items.map((i: any) => i.id)).toEqual(["1004"]);
    expect((await h.call("GET", path, { token: b.token })).body.data.items).toEqual([]);
    for (let i = 0; i < 2; i++) expect((await h.call("DELETE", `${path}/1004`, { token: a.token })).status).toBe(200);
    expect((await h.call("GET", path, { token: a.token })).body.data.items).toEqual([]);
    expect((await h.call("POST", `${path}/9999`, { token: a.token })).status).toBe(404);
  });
});

describe("profile", () => {
  it("saves language and theme", async () => {
    const { token } = await signUp(h, "pref1");
    const put = (body: unknown) => h.call("PUT", "/investors/me/preferences", { token, body });
    expect((await put({ language: "mr", theme: "rose" })).body.data).toEqual({ language: "mr", theme: "rose" });
    expect((await put({ theme: "dark" })).body.data).toEqual({ language: "mr", theme: "dark" });
    expect((await put({ theme: "neon" })).status).toBe(400);
  });
});

describe("content and support", () => {
  const ask = async (text: string, language = "en") => (await h.call("POST", "/assistant/messages", { body: { text, language } })).body.data;

  it("serves built-in articles and pages until a published row replaces them", async () => {
    expect(await get("/content/articles")).toHaveLength(6);
    expect((await get("/content/articles/understanding-sip")).sections).toHaveLength(2);
    expect((await h.call("GET", "/content/articles/nope")).status).toBe(404);
    expect((await get("/content/pages/risk")).version).toBe(0);
    const item = { itemType: "PAGE" as const, slug: "privacy", title: "Privacy", bodyJson: [{ heading: "Privacy", body: "Final text" }, { heading: "Your rights", body: "Ask us" }] };
    await h.deps.db.insert(contentItems).values([{ ...item, version: 1, publishedAt: new Date("2026-01-01") }, { ...item, version: 2, bodyJson: [{ heading: "Privacy", body: "Draft" }] }, { ...item, language: "hi", version: 1, title: "गोपनीयता", publishedAt: new Date("2026-01-01") }]);
    expect(await get("/content/pages/privacy")).toMatchObject({ body: "Final text\n\nYour rights\nAsk us", version: 1 });
    expect((await get("/content/pages/privacy?lang=hi")).title).toBe("गोपनीयता");
    expect((await get("/content/pages/privacy?lang=mr")).title).toBe("Privacy");
  });

  it("answers from approved topics and never names a fund", async () => {
    expect(await ask("Which fund should I buy for a SIP?")).toMatchObject({ text: expect.stringContaining("can’t recommend"), offerTeam: true });
    expect(await ask("How do I pause my SIP?")).toMatchObject({ offerTeam: false, actions: [{ label: "My SIPs", route: "/investor/portfolio/sips" }] });
    expect((await ask("hi")).text).toContain("Namaste");
    expect((await ask("chimney")).offerTeam).toBe(true); // "hi" inside a word does not count
    expect((await ask("What is my KYC status")).text).toContain("Sign in to see");
    const { token } = await signUp(h, "sakhi1");
    expect((await h.call("POST", "/assistant/messages", { token, body: { text: "kyc", language: "en" } })).body.data.text).toContain("have not started");
    expect((await h.call("POST", "/assistant/messages", { token: "stale", body: { text: "kyc" } })).status).toBe(401);
    await h.deps.db.insert(assistantTopics).values({ code: "REDEEM", language: "hi", keywords: ["पैसे"], answer: "हिंदी उत्तर" });
    expect((await ask("मेरे पैसे कब मिलेंगे", "hi")).text).toBe("हिंदी उत्तर");
  });

  it("books callbacks signed in or out, and limits them", async () => {
    const body = { topic: "KYC", slot: "today, 4–6 PM" };
    expect((await h.call("POST", "/support/callbacks", { body })).status).toBe(400);
    const r = await h.call("POST", "/support/callbacks", { body: { ...body, mobile: "98765 43210" } });
    expect(r.body.data.reference).toMatch(/^SC-CB-/);
    const { token } = await signUp(h, "call1");
    expect((await h.call("POST", "/support/callbacks", { token, body: { ...body, mobile: null } })).status).toBe(201);
    for (let i = 0; i < 2; i++) await h.call("POST", "/support/callbacks", { token, body });
    expect((await h.call("POST", "/support/callbacks", { token, body })).status).toBe(429);
  });

  it("keeps an advisor chat per person", async () => {
    const { token } = await signUp(h, "chat1");
    const other = await signUp(h, "chat2");
    const sent = await h.call("POST", "/support/advisor-chat", { token, body: { message: "Can you help?" } });
    expect(sent.body.data).toMatchObject({ advisorName: "Surgam Capital", conversationId: expect.any(String) });
    const read = (t: string, q = "") => h.call("GET", `/support/advisor-chat/messages${q}`, { token: t });
    expect((await read(token)).body.data.messages).toMatchObject([{ sender: "INVESTOR", text: "Can you help?" }]);
    expect((await read(token, `?after=${sent.body.data.messageId}`)).body.data.messages).toEqual([]);
    expect((await read(other.token, `?conversationId=${sent.body.data.conversationId}`)).status).toBe(404);
  });
});
