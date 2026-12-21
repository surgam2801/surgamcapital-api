import { describe, expect, it, vi } from "vitest";
import { loadBseConfig } from "../../server/bse/config";
import { BseError } from "../../server/bse/errors";
import { createTransport, type CallRecord, type CallResult, type Recorder } from "../../server/bse/http";
import { redactText } from "../../server/bse/redact";
import { createSessionManager, newPassKey } from "../../server/bse/session";
import { assertNoFault, buildEnvelope, elementText, escapeXml, tag } from "../../server/bse/soap";
import { createBseClient } from "../../server/bse";

const ENV = { BSE_ENABLED: "true", BSE_BASE_URL: "https://uat.example.test/", BSE_MEMBER_CODE: "12345", BSE_USER_ID: "1234501", BSE_PASSWORD: "S3cret&pw", BSE_API_KEY: "key-123" };
const config = () => {
  const c = loadBseConfig(ENV);
  if (!c.enabled) throw new Error("expected enabled");
  return c;
};
const soapReply = (inner: string) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${inner}</s:Body></s:Envelope>`;
const orderLogin = (result: string) => soapReply(`<getPasswordResponse xmlns="http://bsestarmf.in/"><getPasswordResult>${result}</getPasswordResult></getPasswordResponse>`);
const reply = (text: string, status = 200) => new Response(text, { status });

describe("config", () => {
  it("is off unless switched on", () => {
    expect(loadBseConfig({})).toEqual({ enabled: false });
    expect(loadBseConfig({ BSE_ENABLED: "false", BSE_PASSWORD: "x" })).toEqual({ enabled: false });
  });
  it("names what is missing, never a value", () => {
    const err = (() => {
      try {
        loadBseConfig({ ...ENV, BSE_PASSWORD: "", BSE_API_KEY: undefined });
      } catch (e) {
        return e as BseError;
      }
    })();
    expect(err?.kind).toBe("NOT_CONFIGURED");
    expect(err?.message).toContain("BSE_PASSWORD, BSE_API_KEY");
    expect(err?.message).not.toContain("S3cret");
  });
  it("needs https and keeps only the origin", () => {
    expect(() => loadBseConfig({ ...ENV, BSE_BASE_URL: "http://uat.example.test" })).toThrow(/https/);
    expect(() => loadBseConfig({ ...ENV, BSE_BASE_URL: "not a url" })).toThrow(/valid address/);
    expect(config().baseUrl).toBe("https://uat.example.test");
  });
});

describe("soap", () => {
  it("escapes values and builds the envelope BSE expects", () => {
    expect(escapeXml(`a&b<c>"d"'e'`)).toBe("a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;");
    const xml = buildEnvelope({ action: "http://bsestarmf.in/MFOrderEntry/getPassword", to: "https://h/MFOrder.svc/Secure", ns: ["bses", "http://bsestarmf.in/"], body: tag("bses", "Password", "a&b") });
    expect(xml).toContain("<wsa:Action>http://bsestarmf.in/MFOrderEntry/getPassword</wsa:Action>");
    expect(xml).toContain("<wsa:To>https://h/MFOrder.svc/Secure</wsa:To>");
    expect(xml).toContain("<bses:Password>a&amp;b</bses:Password>");
  });
  it("reads elements whatever their prefix, treats nil as empty, and spots faults", () => {
    expect(elementText(orderLogin("100|abc=="), "getPasswordResult")).toBe("100|abc==");
    expect(elementText(`<a:X xmlns:a="u" xmlns:i="i"><b:Filler i:nil="true"/><b:Status>100</b:Status></a:X>`, "Status")).toBe("100");
    expect(elementText(`<b:Filler i:nil="true"></b:Filler>`, "Filler")).toBeNull();
    expect(elementText("<x/>", "getPasswordResult")).toBeNull();
    expect(() => assertNoFault(soapReply(`<s:Fault><s:Reason><s:Text xml:lang="en">The message could not be processed</s:Text></s:Reason></s:Fault>`))).toThrow(/could not be processed/);
    expect(() => assertNoFault(orderLogin("100|x"))).not.toThrow();
  });
});

describe("redaction", () => {
  it("removes passwords, pass keys and tokens from XML, JSON and pipe replies", () => {
    const xml = `<bses:UserId>1234501</bses:UserId><bses:Password>S3cret&amp;pw</bses:Password><bses:PassKey>AbCd123456</bses:PassKey>`;
    const out = redactText(xml);
    expect(out).toContain("1234501");
    expect(out).not.toContain("S3cret");
    expect(out).not.toContain("AbCd123456");
    expect(redactText(`{"MemberId":"1","Password":"Abc@123","UserId":"2"}`)).toBe(`{"MemberId":"1","Password":"***","UserId":"2"}`);
    expect(redactText(orderLogin("100|UWQ/yLAS7Kmi=="))).not.toContain("UWQ");
    expect(redactText("plain text with S3cret in it", ["S3cret&pw", "S3cret"])).toBe("plain text with *** in it");
  });
  it("makes pass keys of 10 letters and digits", () => {
    for (let i = 0; i < 50; i++) expect(newPassKey()).toMatch(/^[A-Za-z0-9]{10}$/);
  });
});

describe("transport", () => {
  const recorder = () => {
    const events: string[] = [];
    const calls: { call: CallRecord; result?: CallResult }[] = [];
    const r: Recorder = {
      async start(call) {
        events.push("start");
        calls.push({ call });
      },
      async finish(call, result) {
        events.push("finish");
        calls.find((c) => c.call.correlationId === call.correlationId)!.result = result;
      },
    };
    return { r, events, calls };
  };
  const input = { service: "ORDER", operation: "getPassword", url: "https://h/x", headers: { "Content-Type": "text/xml", APIKEY: "key-123" }, body: "<bses:Password>pw1234</bses:Password>" };

  it("records before sending, and keeps secrets out of the record", async () => {
    const rec = recorder();
    const fetchMock = vi.fn(async () => {
      expect(rec.events).toEqual(["start"]); // the record exists before the request leaves
      return reply("ok");
    });
    const t = createTransport({ fetch: fetchMock as never, timeoutMs: 1000, recorder: rec.r });
    const res = await t.post({ ...input, secrets: ["key-123"] });
    expect(res.text).toBe("ok");
    expect(rec.events).toEqual(["start", "finish"]);
    expect(rec.calls[0].call.request).not.toContain("key-123");
    expect(rec.calls[0].call.request).not.toContain("pw1234");
    expect(rec.calls[0].result).toMatchObject({ outcome: "OK", httpStatus: 200 });
  });

  it("sends nothing when the request cannot be recorded", async () => {
    const fetchMock = vi.fn();
    const t = createTransport({ fetch: fetchMock as never, timeoutMs: 1000, recorder: { start: async () => Promise.reject(new Error("db down")), finish: async () => {} } });
    await expect(t.post(input)).rejects.toThrow("db down");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls a timeout an unknown outcome, never a failure, and does not retry", async () => {
    const rec = recorder();
    const fetchMock = vi.fn(async () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" })));
    const t = createTransport({ fetch: fetchMock as never, timeoutMs: 1000, recorder: rec.r });
    const err = (await t.post(input).catch((e) => e)) as BseError;
    expect(err.kind).toBe("UNKNOWN_OUTCOME");
    expect(err.safeToRetry).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(rec.calls[0].result).toMatchObject({ outcome: "UNKNOWN", error: "timed out" });
  });

  it("tells a server error (safe to retry) from a refused request", async () => {
    const t503 = createTransport({ fetch: (async () => reply("down", 503)) as never, timeoutMs: 1000 });
    const e1 = (await t503.post(input).catch((e) => e)) as BseError;
    expect([e1.kind, e1.safeToRetry]).toEqual(["UNAVAILABLE", true]);
    const t400 = createTransport({ fetch: (async () => reply("bad", 400)) as never, timeoutMs: 1000 });
    expect(((await t400.post(input).catch((e) => e)) as BseError).kind).toBe("INVALID_REQUEST");
  });
});

describe("sessions", () => {
  const manager = (fetchMock: ReturnType<typeof vi.fn>, clock: { t: number }, extra = {}) =>
    createSessionManager({ config: config(), transport: createTransport({ fetch: fetchMock as never, timeoutMs: 1000, now: () => clock.t }), now: () => clock.t, passKey: () => "PASSKEY123", ...extra });

  it("logs in with the documented request and reuses the token", async () => {
    const clock = { t: 0 };
    const fetchMock = vi.fn(async () => reply(orderLogin("100|TOKEN-1")));
    const s = manager(fetchMock, clock);
    expect(await s.token("ORDER")).toBe("TOKEN-1");
    expect(await s.token("ORDER")).toBe("TOKEN-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://uat.example.test/MFOrderEntry/MFOrder.svc/Secure");
    expect((init.headers as Record<string, string>)["Content-Type"]).toContain("application/soap+xml");
    const body = String(init.body);
    expect(body).toContain("<wsa:Action>http://bsestarmf.in/MFOrderEntry/getPassword</wsa:Action>");
    expect(body).toContain("<bses:UserId>1234501</bses:UserId>");
    expect(body).toContain("<bses:Password>S3cret&amp;pw</bses:Password>");
    expect(body).toContain("<bses:PassKey>PASSKEY123</bses:PassKey>");
  });

  it("renews before the hour is up, not after", async () => {
    const clock = { t: 0 };
    let n = 0;
    const fetchMock = vi.fn(async () => reply(orderLogin(`100|TOKEN-${++n}`)));
    const s = manager(fetchMock, clock);
    await s.token("ORDER");
    clock.t = 47 * 60_000; // before 80% of an hour
    expect(await s.token("ORDER")).toBe("TOKEN-1");
    clock.t = 49 * 60_000;
    expect(await s.token("ORDER")).toBe("TOKEN-2");
    s.invalidate("ORDER");
    expect(await s.token("ORDER")).toBe("TOKEN-3");
  });

  it("makes one login for many callers at once", async () => {
    const clock = { t: 0 };
    const fetchMock = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return reply(orderLogin("100|SHARED"));
    });
    const s = manager(fetchMock, clock);
    const tokens = await Promise.all(Array.from({ length: 10 }, () => s.token("ORDER")));
    expect(new Set(tokens)).toEqual(new Set(["SHARED"]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops after a refused login, so the user is not locked", async () => {
    const clock = { t: 0 };
    const fetchMock = vi.fn(async () => reply(orderLogin("101|Invalid credentials")));
    const s = manager(fetchMock, clock);
    expect(((await s.token("ORDER").catch((e) => e)) as BseError).kind).toBe("AUTH");
    expect(((await s.token("ORDER").catch((e) => e)) as BseError).message).toContain("not trying again");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clock.t = 61_000;
    await s.token("ORDER").catch(() => {});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not trust a reply it cannot read", async () => {
    const fetchMock = vi.fn(async () => reply(soapReply("<unexpected/>")));
    const e = (await manager(fetchMock, { t: 0 }).token("ORDER").catch((x) => x)) as BseError;
    expect(e.kind).toBe("BAD_RESPONSE");
  });

  it("logs in to the file-upload service with its own request and a 5 minute session", async () => {
    const clock = { t: 0 };
    const fetchMock = vi.fn(async () => reply(soapReply(`<GetPasswordResponse xmlns="http://tempuri.org/"><GetPasswordResult xmlns:b="x" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><b:Filler i:nil="true"/><b:ResponseString>UPLOAD-TOKEN</b:ResponseString><b:Status>100</b:Status></GetPasswordResult></GetPasswordResponse>`)));
    const s = manager(fetchMock, clock);
    expect(await s.token("FILE_UPLOAD")).toBe("UPLOAD-TOKEN");
    const body = String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body);
    expect(body).toContain("IStarMFFileUploadService/GetPassword");
    expect(body).toContain("<star:MemberId>12345</star:MemberId>");
    clock.t = 4.5 * 60_000; // past 80% of 5 minutes
    await s.token("FILE_UPLOAD");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("client", () => {
  it("is null when BSE is off, and pings by logging in", async () => {
    expect(createBseClient({ config: { enabled: false } })).toBeNull();
    const client = createBseClient({ config: config(), fetch: (async () => reply(orderLogin("100|T"))) as never, now: () => 1_000 })!;
    const r = await client.ping();
    expect(r.service).toBe("ORDER");
    expect(r.expiresAt.getTime()).toBe(1_000 + 60 * 60_000);
    expect(JSON.stringify(r)).not.toContain("T\"");
  });
});
