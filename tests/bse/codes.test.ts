// Everything the app lets an investor choose must have a code BSE accepts.
import { describe, expect, it } from "vitest";
import { INCOME_SLABS, OCCUPATIONS, SOURCES_OF_WEALTH } from "../../server/api/exchangeProfile";
import { INCOME_CODE, OCCUPATION_CODE, SOURCE_OF_WEALTH_CODE, codeFor } from "../../server/bse/codes";

describe("BSE code lists", () => {
  it.each([
    ["income", INCOME_SLABS, INCOME_CODE],
    ["occupation", OCCUPATIONS, OCCUPATION_CODE],
    ["source of wealth", SOURCES_OF_WEALTH, SOURCE_OF_WEALTH_CODE],
  ])("%s: every choice has a code, and every code is used once", (_name, offered, codes) => {
    expect(Object.keys(offered).sort()).toEqual(Object.keys(codes).sort());
    const values = Object.values(codes);
    expect(new Set(values).size).toBe(values.length);
  });

  it("matches BSE's published values", () => {
    expect(SOURCE_OF_WEALTH_CODE).toMatchObject({ SALARY: "01", OTHER: "08" });
    expect(INCOME_CODE.BELOW_1_LAKH).toBe("31");
    expect(INCOME_CODE.ABOVE_1_CRORE).toBe("36");
    expect(OCCUPATION_CODE.SERVICE).toBe("02");
  });

  it("refuses to guess a missing code", () => {
    expect(() => codeFor(INCOME_CODE, "NOT_A_SLAB", "income")).toThrow(/no code for income/);
  });
});
