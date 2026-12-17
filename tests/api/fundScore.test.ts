import fs from "node:fs";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fundScores, shelfReviews } from "../../drizzle/schema";
import { byCategory, categoryKey, concerns, coverage, FACTORS, modelFor, parseSheet, scoreFunds, splitFailures, type Fund } from "../../server/api/fundScore";
import { createApiRouter } from "../../server/api";
import { approvedShelf, approveShelf, draftShelf } from "../../server/api/shelf";
import { SCHEMES } from "./fakeFunds";
import { signUp, startApi, type Harness } from "./harness";

vi.mock("../../server/mf/amfi", async () => (await import("./fakeFunds")).amfi);

const sample = () => parseSheet(fs.readFileSync("tests/api/fund-sheet.tsv", "utf8"));
const fund = (over: Partial<Fund> = {}): Fund => ({
  name: "A",
  category: "Large Cap",
  amfiCode: null,
  styleDrift: false,
  trackRecord: 10,
  aum: 5000,
  ter: 1.5,
  managerTenure: 5,
  consistency: 60,
  downsideCapture: 90,
  sortino: 1,
  infoRatio: 0.3,
  top10Weight: 50,
  creditQuality: null,
  durationGap: null,
  ...over,
});

describe("scoring", () => {
  it("gives the same score, filter result and rank as the fund sheet", () => {
    expect(scoreFunds(sample()).map((f) => [f.name.replace("Sample ", "").replace(" Fund", ""), f.score!.toFixed(1), !f.failures.length, f.rank, f.onShelf])).toEqual([
      ["Large Cap A", "88.3", true, 1, true],
      ["Large Cap B", "33.3", false, null, false],
      ["Large Cap C", "71.7", false, null, false],
      ["Large Cap D", "6.7", false, null, false],
      ["Flexi Cap A", "91.7", true, 1, true],
      ["Flexi Cap B", "30.0", false, null, false],
      ["Flexi Cap C", "58.3", false, null, false],
      ["Flexi Cap D", "20.0", true, 2, true],
      ["Mid Cap A", "97.5", true, 1, true],
      ["Mid Cap B", "5.0", false, null, false],
      ["Mid Cap C", "47.5", false, null, false],
    ]);
  });

  it("says why a fund fails, and what the reviewer should look at", () => {
    const scored = scoreFunds(sample());
    expect(scored[2].failures).toEqual(["manager tenure under 2 years"]);
    expect(scored[3].failures).toEqual(["track record under 5 years", "TER not in the cheapest 60%"]);
    const notes = concerns(scored).join("\n");
    expect(notes).toContain("Sample Flexi Cap Fund D: on the shelf with a score of only 20.0.");
    expect(notes).toContain("Large Cap: 1 fund on the shelf");
    expect(notes).toContain("Sample Mid Cap Fund A: style drift was not checked.");
  });

  it("uses weights that add up to 100", () => {
    for (const factors of Object.values(FACTORS)) expect(Object.values(factors).reduce((n, f) => n + f.weight, 0)).toBe(100);
  });

  it("fails style drift and missing numbers instead of guessing", () => {
    const [a, b, c] = scoreFunds([fund(), fund({ name: "B", styleDrift: true }), fund({ name: "C", sortino: null, aum: null })]);
    expect(a.failures).toEqual([]);
    expect(b.failures).toEqual(["style drift"]);
    // A provisional score over the other 85% of the weight, but never a place on the shelf.
    expect(c).toMatchObject({ rank: null, onShelf: false, failures: ["AUM missing", "Sortino missing"] });
    expect(coverage(c.model, c.percentiles)).toBe(85);
    expect(c.score).toBeCloseTo((20 * 100 + 10 * 100 + 5 * 100) / 85);
    const little = scoreFunds([fund({ consistency: null, downsideCapture: null, sortino: null })])[0];
    expect(little).toMatchObject({ score: null, onShelf: false });
  });

  it("says once which numbers no fund has, and lists failed funds last", () => {
    const scored = scoreFunds([fund({ managerTenure: null, trackRecord: 1, consistency: 90 }), fund({ name: "B", managerTenure: null }), fund({ name: "C", category: "Mid Cap", managerTenure: null })]);
    expect(concerns(scored)).toEqual(["No data for manager tenure, so no fund can go on the shelf yet: Large Cap, Mid Cap."]);
    expect(byCategory(scored)[0].funds.map((f) => f.name)).toEqual(["B", "A"]);
    expect(splitFailures(scored[0].failures)).toEqual({ failures: ["track record under 5 years"], missing: ["manager tenure"] });
  });

  it("puts at most three funds of a category on the shelf", () => {
    const many = [1, 2, 3, 4, 5].map((n) => fund({ name: `F${n}`, consistency: 50 + n }));
    expect(scoreFunds(many).filter((f) => f.onShelf).map((f) => [f.name, f.rank])).toEqual([["F3", 3], ["F4", 2], ["F5", 1]]);
  });

  it("scores debt funds on their own factors, with a 3-year track record", () => {
    const debt = (name: string, over: Partial<Fund>) => fund({ name, category: "Corporate Bond", trackRecord: 4, downsideCapture: null, sortino: null, infoRatio: null, creditQuality: 90, durationGap: 0, ...over });
    const [a, b, c] = scoreFunds([
      debt("A", { creditQuality: 100, ter: 0.5, top10Weight: 40 }),
      debt("B", { ter: 0.6 }),
      debt("C", { creditQuality: 70, ter: 0.9, durationGap: 1.5, consistency: 70, top10Weight: 30, trackRecord: 2 }),
    ]);
    // Credit, duration, consistency, TER, top 10. Funds inside their duration range all get full marks.
    expect(a.score).toBeCloseTo(30 + 20 + 0 + 15 + 7.5);
    expect(b.score).toBeCloseTo(15 + 20 + 0 + 7.5 + 0);
    expect(c.score).toBeCloseTo(0 + 0 + 20 + 0 + 15);
    expect(a).toMatchObject({ model: "DEBT", rank: 1, failures: [] });
    expect(c.failures).toEqual(["track record under 3 years", "TER not in the cheapest 60%"]);
  });

  it("knows equity and debt categories, and refuses the rest", () => {
    const names = ["Large & Mid Cap Fund", "ELSS", "Sectoral/ Thematic", "Liquid Fund", "Banking and PSU Fund", "Dynamic Bond", "Ultra Short Term Fund", "Floating Interest Rates Fund", "Aggressive Hybrid Fund", "Equity Savings", "Index Funds"];
    expect(names.map(modelFor)).toEqual(["EQUITY", "EQUITY", "EQUITY", "DEBT", "DEBT", "DEBT", "DEBT", "DEBT", null, null, null]);
    expect(() => scoreFunds([fund({ category: "Aggressive Hybrid" })])).toThrow("no scoring factors");
    for (const [old, renamed] of [["Short Duration Fund", "Short Term Fund"], ["Dynamic Bond", "Dynamic Term Fund"], ["Banking and PSU Fund", "Banking and PSU Debt Fund"]]) expect(categoryKey(old)).toBe(categoryKey(renamed));
    // Old and new AMFI names of one category are compared together.
    expect(scoreFunds([fund({ category: "ELSS" }), fund({ name: "B", category: "ELSS- Tax Saver Fund", consistency: 70 })]).map((f) => f.rank)).toEqual([2, 1]);
  });
});

describe("reading the sheet", () => {
  it("reads CSV with quotes, a byte order mark and Windows line ends", () => {
    const [f, ...more] = parseSheet('﻿Fund name,SEBI category,AUM (₹ cr),TER (%),Style drift,AMFI code\r\n"Alpha, Large",Large Cap,"32,000",1.65%,No,1001\r\n,,,,,\r\n');
    expect(f).toMatchObject({ name: "Alpha, Large", aum: 32000, ter: 1.65, styleDrift: false, amfiCode: "1001", sortino: null });
    expect(more).toEqual([]);
  });

  it("names the row that is wrong", () => {
    const head = "Fund name,SEBI category,Sortino\n";
    expect(() => parseSheet(`${head}A,Large Cap,good`)).toThrow('Row 2: "good" is not valid for Sortino.');
    expect(() => parseSheet(`${head}A,Large Cap,%`)).toThrow('"%" is not valid');
    expect(() => parseSheet(`${head}A,Large Cap,1\nA,Large Cap,2`)).toThrow("Row 3: A is in the sheet twice.");
    expect(() => parseSheet(`${head}A,,1`)).toThrow("no SEBI category");
    expect(() => parseSheet("A,Large Cap,1")).toThrow("column titles");
    expect(() => parseSheet(head)).toThrow("no funds");
  });
});

describe("the shelf", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApi();
  });
  afterAll(() => h.close());
  const alpha = () => fund({ name: "Alpha Large Cap", amfiCode: "1001" });

  it("is empty until somebody signs off, and again once the approval runs out", async () => {
    const { reviewId } = await draftShelf(h.deps, [alpha(), fund({ name: "Other", managerTenure: 1 })], "q4.csv");
    expect(await h.deps.db.select().from(fundScores)).toHaveLength(2); // the failed fund is kept too
    expect(await approvedShelf(h.deps)).toEqual([]);
    await expect(approveShelf(h.deps, reviewId, " ")).rejects.toThrow("name of the person");
    expect(await approveShelf(h.deps, reviewId, "Test Lead")).toEqual({ validTo: "2027-03-12", funds: 1 });
    expect(await approvedShelf(h.deps)).toMatchObject([{ amfiCode: "1001", category: "Large Cap", rank: 1 }]);
    await expect(approveShelf(h.deps, reviewId, "Test Lead")).rejects.toThrow("already approved");
    // A newer draft changes nothing until it is approved. Then it replaces the old shelf.
    const next = await draftShelf(h.deps, [fund({ name: "Beta Liquid", category: "Liquid", amfiCode: "1004", creditQuality: 90, durationGap: 0 })], "q1.csv");
    expect(await approvedShelf(h.deps)).toMatchObject([{ amfiCode: "1001" }]);
    h.setNow("2026-12-13T06:00:00Z");
    await approveShelf(h.deps, next.reviewId, "Test Lead");
    expect(await approvedShelf(h.deps)).toMatchObject([{ amfiCode: "1004" }]);
    h.setNow("2027-03-14T06:00:00Z");
    expect(await approvedShelf(h.deps)).toEqual([]);
    h.setNow("2026-12-12T06:00:00Z");
  });

  it("shows the newest run to the app, in development only", async () => {
    const { token } = await signUp(h);
    await draftShelf(h.deps, sample(), "sample.tsv");
    const { review } = (await h.call("GET", "/fund-review", { token })).body.data;
    expect(review).toMatchObject({ sourceName: "sample.tsv", status: "DRAFT", approvedBy: null, scoredAt: "2026-12-12T06:00:00.000Z" });
    expect(review.concerns).toEqual(concerns(scoreFunds(sample())));
    expect(review.categories.map((c: any) => c.category)).toEqual(["Large Cap", "Flexi Cap", "Mid Cap"]);
    expect(review.categories[1].funds.map((f: any) => [f.name.at(-1), f.score, f.rank])).toEqual([["A", 91.67, 1], ["D", 20, 2], ["C", 58.33, null], ["B", 30, null]]);
    expect(review.categories[0].funds[0].factors[0]).toEqual({ name: "rolling consistency", weight: 25, value: 72, percentile: 100 });
    expect(review.categories[0].funds[0]).toMatchObject({ coverage: 100, failures: [], missing: [] });
    expect((await h.call("GET", "/fund-review")).status).toBe(401);

    const production = express().use(createApiRouter({ ...h.deps, config: { ...h.deps.config, isLocal: false } }));
    const server = production.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/fund-review`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(404);
    await new Promise((r) => server.close(r));
  });

  it("refuses funds without a code, unknown codes and codes of another category", async () => {
    const { reviewId } = await draftShelf(h.deps, sample(), "sample.tsv");
    await expect(approveShelf(h.deps, reviewId, "Test Lead")).rejects.toThrow("need an AMFI code");
    await expect(approveShelf(h.deps, 9999, "Test Lead")).rejects.toThrow("does not exist");
    const before = (await h.deps.db.select().from(shelfReviews)).length;
    await expect(draftShelf(h.deps, [{ ...alpha(), amfiCode: "404" }], "x")).rejects.toThrow("no open Regular Growth fund");
    await expect(draftShelf(h.deps, [{ ...alpha(), amfiCode: "1003" }], "x")).rejects.toThrow("not Large Cap");
    SCHEMES.push({ ...SCHEMES[3], code: "1099", subCategory: "Sectoral Fund" });
    await expect(draftShelf(h.deps, [{ ...alpha(), category: "Sectoral", amfiCode: "1099" }], "x")).rejects.toThrow("this is a debt fund");
    SCHEMES.pop();
    expect(await h.deps.db.select().from(shelfReviews)).toHaveLength(before);
  });
});
