// A stand-in for BSE's network, used when BSE_MODE=sandbox. It receives exactly the bytes the live code
// would send and answers in the formats printed in the BSE StAR MF web services spec (v3.5), so the code
// above it (config, session, transport, recorder) is the code that runs against the real service.
// What it checks is what BSE checks: the SOAP action, the secure endpoint, the credentials, and that a new
// login ends the earlier session. Moving to live is changing BSE_MODE and the credentials, nothing else.
import type { EnabledBseConfig } from "./config";
import { elementText } from "./soap";

export type SandboxOptions = {
  config: EnabledBseConfig;
  now?: () => number;
  /** Wrong logins after which the user is locked, as at BSE. */
  lockAfter?: number;
  /** Makes the sandbox misbehave, to test how callers cope. */
  fault?: (service: string) => "TIMEOUT" | "SERVER_ERROR" | undefined;
};

export type Sandbox = typeof fetch & {
  /** Whether `token` is the current session token for a service, as BSE would judge it. */
  tokenIsValid(service: "ORDER" | "FILE_UPLOAD", token: string): boolean;
  /** How many logins have been seen, per service. */
  logins: { ORDER: number; FILE_UPLOAD: number };
};

const ORDER_PATH = "/MFOrderEntry/MFOrder.svc/Secure";
const UPLOAD_PATH = "/StarMFFileUploadService/StarMFFileUploadService.svc/Secure";
const ORDER_ACTION = "http://bsestarmf.in/MFOrderEntry/getPassword";
const UPLOAD_ACTION = "http://tempuri.org/IStarMFFileUploadService/GetPassword";
const TTL = { ORDER: 60 * 60_000, FILE_UPLOAD: 5 * 60_000 };

const soap = (inner: string) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${inner}</s:Body></s:Envelope>`;
const fault = (reason: string) => soap(`<s:Fault><s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text xml:lang="en-US">${reason}</s:Text></s:Reason></s:Fault>`);
const xml = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "application/soap+xml; charset=utf-8" } });

/** A token that looks like BSE's: base64, about 60 characters. */
const makeToken = (n: number) => Buffer.from(`sandbox-session-${n}-${"x".repeat(32)}`).toString("base64").slice(0, 60);

export function createSandboxFetch(opts: SandboxOptions): Sandbox {
  const { config } = opts;
  const now = opts.now ?? Date.now;
  const lockAfter = opts.lockAfter ?? 5;
  const sessions = new Map<string, { token: string; expiresAt: number }>();
  const wrong = new Map<string, number>();
  const logins = { ORDER: 0, FILE_UPLOAD: 0 };
  let issued = 0;

  const login = (service: "ORDER" | "FILE_UPLOAD", user: string, password: string): { ok: boolean; token?: string; locked?: boolean } => {
    if ((wrong.get(user) ?? 0) >= lockAfter) return { ok: false, locked: true };
    if (user !== config.userId || password !== config.password) {
      wrong.set(user, (wrong.get(user) ?? 0) + 1);
      return { ok: false };
    }
    wrong.delete(user);
    const token = makeToken(++issued);
    sessions.set(service, { token, expiresAt: now() + TTL[service] });
    logins[service]++;
    return { ok: true, token };
  };

  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = String(init?.body ?? "");
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.origin !== config.baseUrl) return new Response("unknown host", { status: 502 });
    const service = url.pathname === ORDER_PATH ? "ORDER" : url.pathname === UPLOAD_PATH ? "FILE_UPLOAD" : null;
    if (!service) return new Response("Not Found", { status: 404 });
    const f = opts.fault?.(service);
    if (f === "TIMEOUT") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    if (f === "SERVER_ERROR") return new Response("Service Unavailable", { status: 503 });
    if (method !== "POST") return new Response("Method Not Allowed", { status: 405 });
    const contentType = new Headers(init?.headers).get("Content-Type") ?? "";
    if (!contentType.includes("application/soap+xml")) return new Response("Unsupported Media Type", { status: 415 });

    // The envelope must name the action and the endpoint it was sent to, as WCF requires.
    const action = elementText(body, "Action");
    const to = elementText(body, "To");
    const expected = service === "ORDER" ? ORDER_ACTION : UPLOAD_ACTION;
    if (action !== expected || to !== url.href) return xml(fault("The message with Action '" + (action ?? "") + "' cannot be processed at the receiver"), 500);

    if (service === "ORDER") {
      const r = login("ORDER", elementText(body, "UserId") ?? "", elementText(body, "Password") ?? "");
      if (!elementText(body, "PassKey")) return xml(fault("PassKey is required"), 500);
      const result = r.ok ? `100|${r.token}` : r.locked ? "101|User is locked. Contact BSE." : "101|Login Failed. Invalid Credentials";
      return xml(soap(`<getPasswordResponse xmlns="http://bsestarmf.in/"><getPasswordResult>${result}</getPasswordResult></getPasswordResponse>`));
    }
    if (elementText(body, "MemberId") !== config.memberCode) {
      return xml(soap(`<GetPasswordResponse xmlns="http://tempuri.org/"><GetPasswordResult xmlns:b="http://schemas.datacontract.org/2004/07/StarMFFileUploadService" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><b:Filler i:nil="true"/><b:ResponseString>Invalid Member Id</b:ResponseString><b:Status>101</b:Status></GetPasswordResult></GetPasswordResponse>`));
    }
    const r = login("FILE_UPLOAD", elementText(body, "UserId") ?? "", elementText(body, "Password") ?? "");
    const token = r.ok ? `<b:ResponseString>${r.token}</b:ResponseString><b:Status>100</b:Status>` : `<b:ResponseString>${r.locked ? "User is locked" : "Invalid Credentials"}</b:ResponseString><b:Status>101</b:Status>`;
    return xml(soap(`<GetPasswordResponse xmlns="http://tempuri.org/"><GetPasswordResult xmlns:b="http://schemas.datacontract.org/2004/07/StarMFFileUploadService" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><b:Filler i:nil="true"/>${token}</GetPasswordResult></GetPasswordResponse>`));
  };

  return Object.assign(handler as typeof fetch, {
    tokenIsValid: (service: "ORDER" | "FILE_UPLOAD", token: string) => {
      const s = sessions.get(service);
      return !!s && s.token === token && now() < s.expiresAt;
    },
    logins,
  });
}
