// BSE's SOAP services need a session token from getPassword before every call. Rules from the spec
// that this file enforces:
//  - a token lasts 1 hour for order entry and 5 minutes for the other services;
//  - a new login for the same user invalidates the earlier token, so only ONE login runs at a time;
//  - several wrong passwords lock the user, so after a refused login we stop trying for a while.
import crypto from "node:crypto";
import type { EnabledBseConfig } from "./config";
import { BseError } from "./errors";
import type { Transport } from "./http";
import { assertNoFault, buildEnvelope, elementText, escapeXml, SOAP_CONTENT_TYPE, tag } from "./soap";

export type SoapService = "ORDER" | "FILE_UPLOAD";

type Descriptor = {
  path: string; // under the base address
  ttlMs: number;
  action: string;
  ns: [string, string];
  body: (c: EnabledBseConfig, passKey: string) => string;
  /** Reads the status code and the token out of the reply. */
  read: (xml: string) => { status: string | null; token: string | null };
};

const BSE_NS: [string, string] = ["bses", "http://bsestarmf.in/"];
const TEMPURI: [string, string] = ["tem", "http://tempuri.org/"];

export const SERVICES: Record<SoapService, Descriptor> = {
  ORDER: {
    path: "/MFOrderEntry/MFOrder.svc",
    ttlMs: 60 * 60_000,
    action: "http://bsestarmf.in/MFOrderEntry/getPassword",
    ns: BSE_NS,
    body: (c, passKey) => `<bses:getPassword>${tag("bses", "UserId", c.userId)}${tag("bses", "Password", c.password)}${tag("bses", "PassKey", passKey)}</bses:getPassword>`,
    // "100|<token>" on success, "101|<reason>" on failure
    read(xml) {
      const result = elementText(xml, "getPasswordResult");
      if (!result) return { status: null, token: null };
      const i = result.indexOf("|");
      return { status: i < 0 ? result : result.slice(0, i), token: i < 0 ? null : result.slice(i + 1) };
    },
  },
  FILE_UPLOAD: {
    path: "/StarMFFileUploadService/StarMFFileUploadService.svc",
    ttlMs: 5 * 60_000,
    action: "http://tempuri.org/IStarMFFileUploadService/GetPassword",
    ns: TEMPURI,
    body: (c) =>
      `<tem:GetPassword><tem:Param xmlns:star="http://schemas.datacontract.org/2004/07/StarMFFileUploadService"><star:MemberId>${escapeXml(c.memberCode)}</star:MemberId><star:Password>${escapeXml(c.password)}</star:Password><star:UserId>${escapeXml(c.userId)}</star:UserId></tem:Param></tem:GetPassword>`,
    read: (xml) => ({ status: elementText(xml, "Status"), token: elementText(xml, "ResponseString") }),
  },
};

export type Session = { token: string; expiresAt: number };

/** A random letters-and-digits string, 10 long (the limit BSE sets for a pass key). */
export const newPassKey = (): string => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  return Array.from(crypto.randomBytes(10), (b) => chars[b % chars.length]).join("");
};

export type SessionOptions = {
  config: EnabledBseConfig;
  transport: Transport;
  now?: () => number;
  passKey?: () => string;
  /** Renew when this share of the lifetime has passed. */
  renewAt?: number;
  /** After a refused login, wait this long before trying again. */
  cooldownMs?: number;
};

export function createSessionManager(opts: SessionOptions) {
  const now = opts.now ?? Date.now;
  const passKey = opts.passKey ?? newPassKey;
  const renewAt = opts.renewAt ?? 0.8;
  const cooldownMs = opts.cooldownMs ?? 60_000;
  const cache = new Map<SoapService, Session>();
  const inFlight = new Map<SoapService, Promise<Session>>();
  const blockedUntil = new Map<SoapService, number>();

  async function login(service: SoapService): Promise<Session> {
    const d = SERVICES[service];
    const wait = (blockedUntil.get(service) ?? 0) - now();
    if (wait > 0) throw new BseError("AUTH", `Login to BSE (${service}) was refused recently; not trying again for ${Math.ceil(wait / 1000)}s to avoid locking the user.`);
    const key = passKey();
    const to = `${opts.config.baseUrl}${d.path}/Secure`;
    const body = buildEnvelope({ action: d.action, to, ns: d.ns, body: d.body(opts.config, key) });
    const res = await opts.transport.post({
      service,
      operation: "getPassword",
      url: to,
      headers: { "Content-Type": SOAP_CONTENT_TYPE },
      body,
      secrets: [opts.config.password, key],
    });
    assertNoFault(res.text, res.correlationId);
    const { status, token } = d.read(res.text);
    if (status !== "100" || !token) {
      // 101 is a refusal. Anything else is a reply we cannot trust either way, so treat both as a stop.
      blockedUntil.set(service, now() + cooldownMs);
      throw new BseError(status === "101" ? "AUTH" : "BAD_RESPONSE", status === "101" ? "BSE refused the login. Check the user id, member code and password." : "BSE sent a login reply that could not be read.", { correlationId: res.correlationId });
    }
    blockedUntil.delete(service);
    const session = { token, expiresAt: now() + d.ttlMs };
    cache.set(service, session);
    return session;
  }

  return {
    /** A token that is valid now. Concurrent callers share one login. */
    async token(service: SoapService): Promise<string> {
      const have = cache.get(service);
      if (have && now() < have.expiresAt - SERVICES[service].ttlMs * (1 - renewAt)) return have.token;
      let pending = inFlight.get(service);
      if (!pending) {
        pending = login(service).finally(() => inFlight.delete(service));
        inFlight.set(service, pending);
      }
      return (await pending).token;
    },
    /** Forget a token, for example when BSE says the session has expired. */
    invalidate(service: SoapService) {
      cache.delete(service);
    },
    /** When the current token for a service stops being valid, or null. Never the token itself. */
    expiresAt: (service: SoapService) => cache.get(service)?.expiresAt ?? null,
  };
}

export type SessionManager = ReturnType<typeof createSessionManager>;
