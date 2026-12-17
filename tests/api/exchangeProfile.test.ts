import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { immutableAuditLogs, investorProfiles } from "../../drizzle/schema";
import { eq } from "drizzle-orm";
import { investor, signUp, startApi, type Harness } from "./harness";

const PATH = "/investors/me/exchange-profile";
const ANSWERS = {
  occupation: "SERVICE",
  incomeSlab: "10_TO_25_LAKH",
  sourceOfWealth: "SALARY",
  pepStatus: "NO",
  birthPlace: "Pune",
  addressLine1: "14 Lake View Road",
  addressLine2: "Indiranagar",
  city: "Bengaluru",
  stateCode: "KA",
  pincode: "560038",
  bornInIndia: true,
  taxResidentOnlyInIndia: true,
  fatcaConfirmed: true,
};

describe("/investors/me/exchange-profile", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApi();
  });
  afterAll(() => h.close());

  it("lists the choices without needing KYC", async () => {
    const { token } = await signUp(h);
    const res = await h.call("GET", `${PATH}/options`, { token });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.occupations).toContainEqual({ code: "SERVICE", label: "Salaried" });
    expect(d.states).toContainEqual({ code: "KA", label: "Karnataka" });
    expect(d.incomeSlabs).toHaveLength(6);
    expect((await h.call("GET", `${PATH}/options`)).status).toBe(401);
  });

  it("needs KYC before anything is saved", async () => {
    const { token } = await signUp(h);
    expect((await h.call("GET", PATH, { token })).body.data).toEqual({ profile: null });
    const res = await h.call("PUT", PATH, { token, body: ANSWERS });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("KYC_REQUIRED");
  });

  it("saves, shows and replaces the answers, and records the PEP flag", async () => {
    const u = await investor(h);
    const saved = await h.call("PUT", PATH, { token: u.token, body: ANSWERS });
    expect(saved.status).toBe(200);
    expect(saved.body.data.profile).toMatchObject({
      occupation: "SERVICE",
      incomeSlab: "10_TO_25_LAKH",
      pepStatus: "NO",
      birthPlace: "Pune",
      address: { line1: "14 Lake View Road", line2: "Indiranagar", line3: null, city: "Bengaluru", stateCode: "KA", pincode: "560038", country: "IN" },
      ckycNumber: null,
    });
    const again = await h.call("PUT", PATH, { token: u.token, body: { ...ANSWERS, occupation: "BUSINESS", pepStatus: "RELATIVE", ckycNumber: "12345678901234" } });
    expect(again.body.data.profile).toMatchObject({ occupation: "BUSINESS", pepStatus: "RELATIVE", ckycNumber: "12345678901234" });
    expect((await h.call("GET", PATH, { token: u.token })).body.data.profile.occupation).toBe("BUSINESS");
    const [p] = await h.deps.db.select().from(investorProfiles);
    expect(typeof p.pepFlag).toBe("boolean");
    const logs = await h.deps.db.select().from(immutableAuditLogs).where(eq(immutableAuditLogs.action, "EXCHANGE_PROFILE_SAVED"));
    expect(logs.length).toBeGreaterThanOrEqual(2);
  });

  it("refuses answers the exchange would reject", async () => {
    const u = await investor(h);
    const bad = async (patch: Record<string, unknown>) => (await h.call("PUT", PATH, { token: u.token, body: { ...ANSWERS, ...patch } })).status;
    expect(await bad({ pincode: "56003" })).toBe(400);
    expect(await bad({ pincode: "060038" })).toBe(400);
    expect(await bad({ stateCode: "XX" })).toBe(400);
    expect(await bad({ addressLine1: "x".repeat(41) })).toBe(400);
    expect(await bad({ addressLine1: "Flat 4 | Tower" })).toBe(400); // a pipe would shift every later field
    expect(await bad({ addressLine2: null, addressLine3: "Near park" })).toBe(400);
    expect(await bad({ ckycNumber: "123" })).toBe(400);
    expect(await bad({ fatcaConfirmed: false })).toBe(400);
    expect(await bad({ bornInIndia: false })).toBe(400);
    expect(await bad({ taxResidentOnlyInIndia: false })).toBe(400);
    expect(await bad({ occupation: "PIRATE" })).toBe(400);
    expect((await h.call("GET", PATH, { token: u.token })).body.data).toEqual({ profile: null });
  });
});
