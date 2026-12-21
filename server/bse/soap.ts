// SOAP 1.2 with WS-Addressing, the shape BSE's WCF services expect. Only what the BSE services use.
import { BseError } from "./errors";

export const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export type Envelope = {
  /** wsa:Action, for example http://bsestarmf.in/MFOrderEntry/getPassword */
  action: string;
  /** wsa:To: the secure endpoint the request is sent to */
  to: string;
  /** Namespace prefix and URI used in the body, for example ["bses", "http://bsestarmf.in/"] */
  ns: [prefix: string, uri: string];
  /** Inner XML of soap:Body. Build values with `tag()` so they are escaped. */
  body: string;
};

export const SOAP_CONTENT_TYPE = "application/soap+xml; charset=utf-8";

export function buildEnvelope(e: Envelope): string {
  const [prefix, uri] = e.ns;
  return (
    `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:${prefix}="${escapeXml(uri)}">` +
    `<soap:Header xmlns:wsa="http://www.w3.org/2005/08/addressing"><wsa:Action>${escapeXml(e.action)}</wsa:Action><wsa:To>${escapeXml(e.to)}</wsa:To></soap:Header>` +
    `<soap:Body>${e.body}</soap:Body></soap:Envelope>`
  );
}

/** `<prefix:name>escaped value</prefix:name>` */
export const tag = (prefix: string, name: string, value: string | number) => `<${prefix}:${name}>${escapeXml(String(value))}</${prefix}:${name}>`;

const FAULT = /<(?:[\w-]+:)?Fault\b[\s\S]*?<(?:[\w-]+:)?Text\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Text>/;

/** The text inside the first `<name>` element, whatever its namespace prefix. Null if absent or nil. */
export function elementText(xml: string, name: string): string | null {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b([^>]*)>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`).exec(xml);
  if (!m || /i:nil="true"/.test(m[1])) return null;
  return unescapeXml(m[2]).trim();
}

/** Throws if BSE replied with a SOAP fault, so a fault is never read as a result. */
export function assertNoFault(xml: string, correlationId?: string): void {
  const f = FAULT.exec(xml);
  if (f) throw new BseError("INVALID_REQUEST", `BSE rejected the request: ${unescapeXml(f[1]).trim().slice(0, 300)}`, { correlationId });
  if (/<(?:[\w-]+:)?Fault\b/.test(xml)) throw new BseError("INVALID_REQUEST", "BSE rejected the request with a SOAP fault", { correlationId });
}
