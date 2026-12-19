// One set of expectations, run twice: always against the sandbox, and against the real BSE UAT service
// when asked for. If the sandbox and BSE ever disagree, this is where it shows.
//   BSE_CONTRACT_TESTS=1 BSE_ENABLED=true BSE_BASE_URL=... BSE_MEMBER_CODE=... BSE_USER_ID=... BSE_PASSWORD=... BSE_API_KEY=... pnpm test tests/bse
// Only logs in (nothing is created at BSE). A wrong password counts toward BSE's lockout: run it once.
import { describe, expect, it } from "vitest";
import { createBseClient, loadBseConfig } from "../../server/bse";

const targets = [
  { name: "sandbox", enabled: true, env: { BSE_ENABLED: "true", BSE_MODE: "sandbox" } as Record<string, string | undefined> },
  { name: "BSE UAT", enabled: process.env.BSE_CONTRACT_TESTS === "1", env: process.env as Record<string, string | undefined> },
];

for (const t of targets) {
  describe.skipIf(!t.enabled)(`login contract: ${t.name}`, () => {
    const client = () => {
      const c = createBseClient({ config: loadBseConfig(t.env, { allowSandbox: t.name === "sandbox" }) });
      expect(c, "BSE_ENABLED must be true").not.toBeNull();
      return c!;
    };
    it("logs in to order entry and reports when the session ends", async () => {
      const r = await client().ping("ORDER");
      expect(r.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });
    it("logs in to the file-upload service, with a shorter session", async () => {
      const c = client();
      const order = await c.ping("ORDER");
      const upload = await c.ping("FILE_UPLOAD");
      expect(upload.expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(upload.expiresAt.getTime()).toBeLessThan(order.expiresAt.getTime());
    });
  });
}
