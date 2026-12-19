// One place where requests leave for BSE. It never retries: a request whose outcome is unknown
// (timeout, dropped connection) is reported as UNKNOWN_OUTCOME and the caller decides, usually by
// asking BSE what happened. Every call is announced to `recorder.start` BEFORE it is sent, so a
// request that cannot be recorded is not sent at all.
import crypto from "node:crypto";
import { BseError } from "./errors";
import { redactHeaders, redactText } from "./redact";

export type CallRecord = {
  correlationId: string;
  service: string;
  operation: string;
  /** Our own reference for what this call is about (an order number, a client code). */
  reference: string | null;
  url: string;
  request: string; // already redacted
};

export type CallResult = {
  outcome: "OK" | "FAILED" | "UNKNOWN";
  httpStatus: number | null;
  response: string | null; // already redacted
  error: string | null;
  durationMs: number;
};

export interface Recorder {
  start(call: CallRecord): Promise<void>;
  finish(call: CallRecord, result: CallResult): Promise<void>;
}

export const noRecorder: Recorder = { async start() {}, async finish() {} };

export type PostInput = {
  service: string;
  operation: string;
  reference?: string | null;
  url: string;
  headers: Record<string, string>;
  body: string;
  /** Secret values that may appear in the exchange, removed from what is recorded. */
  secrets?: string[];
};

export type Transport = { post(input: PostInput): Promise<{ status: number; text: string; correlationId: string }> };

export function createTransport(opts: { fetch?: typeof fetch; timeoutMs: number; recorder?: Recorder; now?: () => number }): Transport {
  const doFetch = opts.fetch ?? fetch;
  const recorder = opts.recorder ?? noRecorder;
  const now = opts.now ?? Date.now;
  return {
    async post(input) {
      const correlationId = crypto.randomUUID();
      const secrets = input.secrets ?? [];
      const call: CallRecord = {
        correlationId,
        service: input.service,
        operation: input.operation,
        reference: input.reference ?? null,
        url: input.url,
        request: JSON.stringify({ headers: redactHeaders(input.headers), body: redactText(input.body, secrets) }),
      };
      // If the record cannot be written, nothing is sent.
      await recorder.start(call);
      const began = now();
      const finish = (r: Omit<CallResult, "durationMs">) => recorder.finish(call, { ...r, durationMs: now() - began }).catch((e) => console.error(`[bse] could not record the result of ${correlationId}: ${(e as Error).message}`));
      let res: Response;
      try {
        res = await doFetch(input.url, { method: "POST", headers: input.headers, body: input.body, signal: AbortSignal.timeout(opts.timeoutMs) });
      } catch (err) {
        const reason = (err as Error).name === "TimeoutError" ? "timed out" : "connection failed";
        await finish({ outcome: "UNKNOWN", httpStatus: null, response: null, error: reason });
        throw new BseError("UNKNOWN_OUTCOME", `The request to BSE ${reason}; it may or may not have been processed.`, { correlationId });
      }
      let text: string;
      try {
        text = await res.text();
      } catch {
        await finish({ outcome: "UNKNOWN", httpStatus: res.status, response: null, error: "reply was cut off" });
        throw new BseError("UNKNOWN_OUTCOME", "The reply from BSE was cut off; the request may have been processed.", { status: res.status, correlationId });
      }
      const shown = redactText(text, secrets).slice(0, 20_000);
      if (res.status >= 500) {
        await finish({ outcome: "FAILED", httpStatus: res.status, response: shown, error: `HTTP ${res.status}` });
        throw new BseError("UNAVAILABLE", `BSE is not available right now (HTTP ${res.status}).`, { status: res.status, correlationId });
      }
      // SOAP faults come as HTTP 500 above or 200 with a fault body; callers check the body.
      if (res.status >= 400) {
        await finish({ outcome: "FAILED", httpStatus: res.status, response: shown, error: `HTTP ${res.status}` });
        throw new BseError("INVALID_REQUEST", `BSE refused the request (HTTP ${res.status}).`, { status: res.status, correlationId });
      }
      await finish({ outcome: "OK", httpStatus: res.status, response: shown, error: null });
      return { status: res.status, text, correlationId };
    },
  };
}
