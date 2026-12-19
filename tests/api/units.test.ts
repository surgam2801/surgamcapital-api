import { describe, expect, it } from "vitest";
import { loadConfig } from "../../server/api/config";
import { canonical, decryptText, encryptText } from "../../server/api/crypto";
import { addBusinessDays, addMonths, ageOn, istDate, nextSipDate } from "../../server/api/dates";
import { performance, thin } from "../../server/api/fundData";
import { buildPosition, xirr, type Txn } from "../../server/api/positions";
import { createProviders } from "../../server/api/providers";
import { financialYear, toCsv } from "../../server/api/reports";

const txn = (id: number, type: string, tradeDate: string, units: number, amount: number): Txn => ({ id, type, tradeDate, units, amount, nav: amount / units, goalId: null });

describe("positions", () => {
  it("sells the oldest units first", () => {
    const p = buildPosition([txn(1, "PURCHASE", "2024-01-01", 100, 1000), txn(2, "PURCHASE", "2025-01-01", 100, 2000), txn(3, "REDEMPTION", "2026-01-01", 150, 4500)]);
    expect(p).toMatchObject({ units: 50, cost: 1000 });
    expect(p.sales.map((s) => [s.boughtOn, s.units, s.cost, s.proceeds, s.gain])).toEqual([["2024-01-01", 100, 1000, 3000, 2000], ["2025-01-01", 50, 1000, 1500, 500]]);
  });
  it("reaches exactly zero after many small trades", () => {
    const buys = Array.from({ length: 300 }, (_, i) => txn(i, "SIP", "2024-01-01", 0.1001, 10));
    expect(buildPosition([...buys, txn(999, "REDEMPTION", "2025-01-01", 30.03, 4000)])).toMatchObject({ units: 0, cost: 0, lots: [] });
  });
  it("refuses to sell more than was bought", () => {
    expect(() => buildPosition([txn(1, "PURCHASE", "2024-01-01", 1, 10), txn(2, "REDEMPTION", "2024-02-01", 1.0001, 11)])).toThrow();
  });
  it("matches the spreadsheet example for XIRR", () => {
    const flows = [["2008-01-01", -10000], ["2008-03-01", 2750], ["2008-10-30", 4250], ["2009-02-15", 3250], ["2009-04-01", 2750]].map(([date, amount]) => ({ date: String(date), amount: Number(amount) }));
    expect(xirr(flows)).toBeCloseTo(37.34, 2);
    expect(xirr([{ date: "2026-01-01", amount: -100 }, { date: "2026-01-10", amount: 101 }])).toBeNull();
    expect(xirr([{ date: "2025-01-01", amount: -100 }, { date: "2026-01-01", amount: 60 }])).toBeCloseTo(-40, 1);
  });
});

describe("dates", () => {
  it("uses Indian days", () => {
    expect(istDate(new Date("2026-12-31T18:29:59Z"))).toBe("2026-12-31");
    expect(istDate(new Date("2026-12-31T18:30:00Z"))).toBe("2027-01-01");
  });
  it("finds SIP dates, month ends, working days and ages", () => {
    expect(nextSipDate(12, "2026-12-12")).toBe("2027-01-12");
    expect(nextSipDate(13, "2026-12-12")).toBe("2026-12-13");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addBusinessDays("2026-12-11", 1)).toBe("2026-12-14");
    expect([ageOn("2008-12-13", "2026-12-12"), ageOn("2008-12-12", "2026-12-12")]).toEqual([17, 18]);
  });
  it("names financial years", () => {
    expect(financialYear(undefined, "2026-03-31")).toEqual({ label: "2025-26", from: "2025-04-01", to: "2026-03-31" });
    expect(financialYear("1999-00", "2026-12-12").label).toBe("1999-00");
    expect(() => financialYear("2026-28", "2026-12-12")).toThrow();
  });
});

describe("fund maths", () => {
  it("has no returns without data or across a gap", () => {
    expect(performance([], "x").every((m) => m.status === "UNAVAILABLE")).toBe(true);
    const gap = [{ date: "2020-01-01", nav: 10 }, { date: "2026-12-01", nav: 20 }, { date: "2026-12-11", nav: 21 }];
    const by = Object.fromEntries(performance(gap, "x").map((m) => [m.period, m.status]));
    expect(by).toMatchObject({ "1Y": "UNAVAILABLE", "3Y": "UNAVAILABLE", SINCE_INCEPTION: "AVAILABLE" });
  });
  it("keeps the last point of each month", () => {
    const points = ["2026-10-30", "2026-10-31", "2026-11-02", "2026-11-30", "2026-12-01"].map((date, nav) => ({ date, nav }));
    expect(thin(points, "MONTHLY").map((p) => p.date)).toEqual(["2026-10-31", "2026-11-30", "2026-12-01"]);
  });
});

describe("safety", () => {
  const secret = Buffer.alloc(32, 7).toString("base64");
  const production = { NODE_ENV: "production", API_MASTER_SECRET: secret, DATABASE_URL: "postgres://u:p@db/surgam", DISTRIBUTOR_NAME: "Surgam", DISTRIBUTOR_ARN: "ARN-1", PUBLIC_BASE_URL: "https://api.example.com" } as NodeJS.ProcessEnv;

  it("will not start in production with missing or test-only settings", () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/API_MASTER_SECRET is not set.*DATABASE_URL is not set/);
    expect(() => loadConfig({ ...production, DEV_FIXED_OTP: "123456" })).toThrow(/DEV_FIXED_OTP/);
    expect(() => loadConfig({ ...production, DATABASE_URL: "pglite:x" })).toThrow(/postgres:\/\/ URL/);
    expect(() => loadConfig({ ...production, API_MASTER_SECRET: "c2hvcnQ=" })).toThrow(/32 bytes/);
    expect(loadConfig(production)).toMatchObject({ isLocal: false, jobsEnabled: false, fixedOtp: null });
  });
  it("uses no mock provider in production", async () => {
    const p = createProviders(loadConfig(production));
    for (const call of [p.sms.send("x", "y"), p.kyc.lookup({ pan: "x", mobile: "y" }), p.payment.status("x"), p.exchange.submit({} as never), p.files.put("x", Buffer.from("y"))]) {
      await expect(call).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });
    }
  });
  it("ties encrypted text to its place", () => {
    const key = Buffer.alloc(32, 1);
    const box = encryptText(key, "ABCDE1234F", "investor-pan:1");
    expect(decryptText(key, box, "investor-pan:1")).toBe("ABCDE1234F");
    expect(() => decryptText(key, box, "investor-pan:2")).toThrow();
  });
  it("hashes equal requests equally", () => {
    expect(canonical({ b: 1, a: [{ d: undefined, c: 2 }] })).toBe(canonical({ a: [{ c: 2 }], b: 1 }));
  });
  it("stops spreadsheet formulas", () => {
    expect(toCsv([['=HYPERLINK("x")', -5, "a,b"]])).toBe('﻿"\'=HYPERLINK(""x"")",-5,"a,b"\r\n');
  });
});
