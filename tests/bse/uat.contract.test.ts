// Talks to the real BSE UAT service. Skipped unless you ask for it:
//   BSE_CONTRACT_TESTS=1 BSE_ENABLED=true BSE_BASE_URL=... BSE_MEMBER_CODE=... BSE_USER_ID=... BSE_PASSWORD=... BSE_API_KEY=... pnpm test tests/bse
// It only logs in (nothing is created at BSE). A wrong password counts toward BSE's lockout, so
// run it once, not in a loop.
import { describe, expect, it } from "vitest";
import { createBseClient, loadBseConfig } from "../../server/bse";

describe.skipIf(process.env.BSE_CONTRACT_TESTS !== "1")("BSE UAT", () => {
  it("logs in to order entry and reports when the session ends", async () => {
    const client = createBseClient({ config: loadBseConfig(process.env) });
    expect(client, "BSE_ENABLED must be true").not.toBeNull();
    const r = await client!.ping("ORDER");
    expect(r.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("logs in to the file-upload service", async () => {
    const client = createBseClient({ config: loadBseConfig(process.env) });
    const r = await client!.ping("FILE_UPLOAD");
    expect(r.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});
