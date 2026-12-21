import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { bseRequests } from "../../drizzle/schema";
import { decryptText } from "../../server/api/crypto";
import { pingBse } from "../../server/api/jobs";
import { bseFor } from "../../server/api/providers/bse";
import { startApi, type Harness } from "../api/harness";

const ENV = { BSE_ENABLED: "true", BSE_BASE_URL: "https://uat.example.test", BSE_MEMBER_CODE: "12345", BSE_USER_ID: "1234501", BSE_PASSWORD: "S3cret-pw-value", BSE_API_KEY: "key-123" };
const login = (r: string) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><getPasswordResponse xmlns="http://bsestarmf.in/"><getPasswordResult>${r}</getPasswordResult></getPasswordResponse></s:Body></s:Envelope>`;

let h: Harness;
beforeAll(async () => {
  h = await startApi();
});
afterAll(() => h.close());

describe("BSE requests are stored, encrypted and without secrets", () => {
  it("does nothing while BSE is off", async () => {
    expect(bseFor(h.deps, {})).toBeNull();
    await pingBse(h.deps); // no BSE_ENABLED in the test environment
    expect(await h.deps.db.select().from(bseRequests)).toHaveLength(0);
  });

  it("stores the login and its reply, with the password and token removed", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(login("100|SESSION-TOKEN-XYZ"), { status: 200 })) as never;
    try {
      const { createBseClient, loadBseConfig } = await import("../../server/bse");
      const { bseRecorder } = await import("../../server/api/providers/bseRecorder");
      const client = createBseClient({ config: loadBseConfig(ENV), recorder: bseRecorder(h.deps), now: () => h.deps.now().getTime() })!;
      const r = await client.ping();
      expect(r.expiresAt.getTime()).toBe(h.deps.now().getTime() + 60 * 60_000);
    } finally {
      globalThis.fetch = real;
    }
    const [row] = await h.deps.db.select().from(bseRequests).where(eq(bseRequests.operation, "getPassword"));
    expect(row).toMatchObject({ service: "ORDER", status: "OK", httpStatus: 200 });
    expect(row.completedAt).not.toBeNull();
    // Encrypted at rest.
    expect(row.requestEncrypted).not.toContain("1234501");
    const ctx = `bse:${row.correlationId}`;
    const request = decryptText(h.deps.config.encryptionKey, row.requestEncrypted, ctx);
    const response = decryptText(h.deps.config.encryptionKey, row.responseEncrypted!, ctx);
    expect(request).toContain("1234501"); // the user id is useful to keep
    for (const secret of ["S3cret-pw-value", "SESSION-TOKEN-XYZ"]) {
      expect(request).not.toContain(secret);
      expect(response).not.toContain(secret);
    }
  });

  it("keeps an unknown outcome as UNKNOWN, so nothing is assumed", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" }))) as never;
    try {
      const { createBseClient, loadBseConfig } = await import("../../server/bse");
      const { bseRecorder } = await import("../../server/api/providers/bseRecorder");
      const client = createBseClient({ config: loadBseConfig(ENV), recorder: bseRecorder(h.deps) })!;
      await expect(client.ping()).rejects.toMatchObject({ kind: "UNKNOWN_OUTCOME" });
    } finally {
      globalThis.fetch = real;
    }
    const rows = await h.deps.db.select().from(bseRequests).where(eq(bseRequests.status, "UNKNOWN"));
    expect(rows).toHaveLength(1);
    expect(rows[0].error).toBe("timed out");
  });
});
