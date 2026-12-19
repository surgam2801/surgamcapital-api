// The sandbox stands in for BSE's network. The code above it is the code that runs live, so these tests
// also prove that code against replies in the format the BSE spec prints.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { bseRequests } from "../../drizzle/schema";
import { decryptText } from "../../server/api/crypto";
import { pingBse } from "../../server/api/jobs";
import { bseFor } from "../../server/api/providers/bse";
import { createBseClient, createSandboxFetch, loadBseConfig, bseReadiness, type BseError } from "../../server/bse";
import { startApi, type Harness } from "../api/harness";

const SANDBOX = { BSE_ENABLED: "true", BSE_MODE: "sandbox" };
const config = (extra: Record<string, string> = {}) => {
  const c = loadBseConfig({ ...SANDBOX, ...extra }, { allowSandbox: true });
  if (!c.enabled) throw new Error("expected enabled");
  return c;
};

describe("sandbox mode", () => {
  it("needs no credentials, and is refused unless development allows it", () => {
    expect(config()).toMatchObject({ mode: "sandbox", baseUrl: "https://sandbox.bse.invalid" });
    expect(() => loadBseConfig(SANDBOX)).toThrow(/only for development/);
    expect(() => loadBseConfig({ BSE_ENABLED: "true", BSE_MODE: "demo" }, { allowSandbox: true })).toThrow(/live or sandbox/);
    // Live mode is unchanged and still demands everything.
    expect(() => loadBseConfig({ BSE_ENABLED: "true", BSE_MODE: "live" }, { allowSandbox: true })).toThrow(/BSE_BASE_URL/);
  });

  it("logs in to both services through the real session code", async () => {
    const client = createBseClient({ config: config() })!;
    const order = await client.ping("ORDER");
    expect(order.expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    const upload = await client.ping("FILE_UPLOAD");
    expect(upload.expiresAt.getTime()).toBeLessThan(Date.now() + 6 * 60_000);
  });

  it("answers in the spec's formats", async () => {
    const c = config();
    const sandbox = createSandboxFetch({ config: c });
    const soapHeaders = { "Content-Type": "application/soap+xml; charset=utf-8" };
    const env = (action: string, to: string, body: string) =>
      `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:bses="http://bsestarmf.in/"><soap:Header xmlns:wsa="http://www.w3.org/2005/08/addressing"><wsa:Action>${action}</wsa:Action><wsa:To>${to}</wsa:To></soap:Header><soap:Body>${body}</soap:Body></soap:Envelope>`;
    const url = `${c.baseUrl}/MFOrderEntry/MFOrder.svc/Secure`;
    const login = (password: string) =>
      sandbox(url, { method: "POST", headers: soapHeaders, body: env("http://bsestarmf.in/MFOrderEntry/getPassword", url, `<bses:getPassword><bses:UserId>${c.userId}</bses:UserId><bses:Password>${password}</bses:Password><bses:PassKey>AbC123xYz9</bses:PassKey></bses:getPassword>`) });
    const ok = await (await login(c.password)).text();
    expect(ok).toMatch(/<getPasswordResult>100\|[A-Za-z0-9+/=]{20,}<\/getPasswordResult>/);
    expect(await (await login("wrong")).text()).toContain("<getPasswordResult>101|");
  });

  it("checks the action, the endpoint and the content type, as BSE does", async () => {
    const c = config();
    const sandbox = createSandboxFetch({ config: c });
    const url = `${c.baseUrl}/MFOrderEntry/MFOrder.svc/Secure`;
    const post = (headers: Record<string, string>, body: string, to = url) => sandbox(to, { method: "POST", headers, body });
    const soapHeaders = { "Content-Type": "application/soap+xml" };
    const wrongAction = await post(soapHeaders, `<wsa:Action>http://x/other</wsa:Action><wsa:To>${url}</wsa:To>`);
    expect(wrongAction.status).toBe(500);
    expect(await wrongAction.text()).toContain("Fault");
    expect((await post({ "Content-Type": "text/xml" }, "<x/>")).status).toBe(415);
    expect((await sandbox(url, { method: "GET" })).status).toBe(405);
    expect((await sandbox(`${c.baseUrl}/nope`, { method: "POST", headers: soapHeaders, body: "" })).status).toBe(404);
  });

  it("a new login ends the earlier session, as at BSE", async () => {
    const c = config();
    let t = 1_000;
    const sandbox = createSandboxFetch({ config: c, now: () => t });
    const a = createBseClient({ config: c, fetch: sandbox, now: () => t })!;
    const b = createBseClient({ config: c, fetch: sandbox, now: () => t })!; // another server with its own session cache
    await a.sessions.token("ORDER");
    const tokenA = await a.sessions.token("ORDER");
    expect(sandbox.tokenIsValid("ORDER", tokenA)).toBe(true);
    const tokenB = await b.sessions.token("ORDER");
    expect(sandbox.tokenIsValid("ORDER", tokenA)).toBe(false);
    expect(sandbox.tokenIsValid("ORDER", tokenB)).toBe(true);
    t += 61 * 60_000;
    expect(sandbox.tokenIsValid("ORDER", tokenB)).toBe(false);
  });

  it("locks the user after repeated wrong logins, and our session code does not push towards it", async () => {
    const c = config();
    let t = 0;
    const sandbox = createSandboxFetch({ config: c, now: () => t });
    const wrong = { ...c, password: "not-the-password" };
    const client = createBseClient({ config: wrong, fetch: sandbox, now: () => t })!;
    // One refusal, then our own cool-down stops every further attempt.
    expect(((await client.ping().catch((e) => e)) as BseError).kind).toBe("AUTH");
    for (let i = 0; i < 20; i++) await client.ping().catch(() => {});
    expect(sandbox.logins.ORDER).toBe(0);
    // Even after the cool-down, the right password still works: the user was never locked.
    const good = createBseClient({ config: c, fetch: sandbox, now: () => t })!;
    expect((await good.ping()).service).toBe("ORDER");
  });

  it("can be told to time out or fail, so callers can be tested against it", async () => {
    const c = config();
    const timeout = createBseClient({ config: c, fetch: createSandboxFetch({ config: c, fault: () => "TIMEOUT" }) })!;
    expect(((await timeout.ping().catch((e) => e)) as BseError).kind).toBe("UNKNOWN_OUTCOME");
    const down = createBseClient({ config: c, fetch: createSandboxFetch({ config: c, fault: () => "SERVER_ERROR" }) })!;
    expect(((await down.ping().catch((e) => e)) as BseError).kind).toBe("UNAVAILABLE");
  });
});

describe("readiness", () => {
  it("lists what is missing without printing any value", () => {
    const env = { BSE_ENABLED: "true", BSE_USER_ID: "1234501", BSE_PASSWORD: "S3cret-value" };
    const items = bseReadiness(env);
    const by = (k: string) => items.find((i) => i.item === k)!;
    expect(by("BSE_USER_ID").status).toBe("ready");
    expect(by("BSE_API_KEY").status).toBe("missing");
    expect(by("Scheme master file").status).toBe("missing");
    expect(JSON.stringify(items)).not.toContain("S3cret-value");
    expect(JSON.stringify(items)).not.toContain("1234501");
  });
  it("says plainly that sandbox mode reaches nobody", () => {
    const items = bseReadiness(SANDBOX);
    expect(items.find((i) => i.item === "Mode")).toMatchObject({ status: "sandbox" });
    expect(items.find((i) => i.item === "BSE_PASSWORD")!.status).toBe("sandbox");
  });
});

describe("through the API's own wiring", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApi();
  });
  afterAll(() => h.close());

  it("the ping job, the recorder and the database all work in sandbox mode", async () => {
    const real = { ...process.env };
    Object.assign(process.env, SANDBOX);
    try {
      expect(bseFor(h.deps)).not.toBeNull();
      await pingBse(h.deps);
    } finally {
      for (const k of Object.keys(SANDBOX)) delete process.env[k];
      Object.assign(process.env, real);
    }
    const [row] = await h.deps.db.select().from(bseRequests).where(eq(bseRequests.operation, "getPassword"));
    expect(row).toMatchObject({ service: "ORDER", status: "OK", httpStatus: 200, url: "https://sandbox.bse.invalid/MFOrderEntry/MFOrder.svc/Secure" });
    const response = decryptText(h.deps.config.encryptionKey, row.responseEncrypted!, `bse:${row.correlationId}`);
    expect(response).toContain("getPasswordResult");
    expect(response).not.toMatch(/100\|[A-Za-z0-9+/=]{10,}/); // the token is not kept
  });
});
