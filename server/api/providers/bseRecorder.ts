// Bridge between the BSE layer and our database: stores each call to the exchange, encrypted.
import { eq } from "drizzle-orm";
import { bseRequests } from "../../../drizzle/schema";
import type { CallRecord, CallResult, Recorder } from "../../bse";
import { encryptText } from "../crypto";
import type { Deps } from "../deps";

export function bseRecorder(deps: Pick<Deps, "db" | "config" | "now">): Recorder {
  const context = (correlationId: string) => `bse:${correlationId}`;
  return {
    async start(call: CallRecord) {
      await deps.db.insert(bseRequests).values({
        correlationId: call.correlationId,
        service: call.service,
        operation: call.operation,
        reference: call.reference,
        url: call.url.slice(0, 255),
        requestEncrypted: encryptText(deps.config.encryptionKey, call.request, context(call.correlationId)),
      });
    },
    async finish(call: CallRecord, r: CallResult) {
      await deps.db
        .update(bseRequests)
        .set({
          status: r.outcome === "OK" ? "OK" : r.outcome === "UNKNOWN" ? "UNKNOWN" : "FAILED",
          httpStatus: r.httpStatus,
          responseEncrypted: r.response === null ? null : encryptText(deps.config.encryptionKey, r.response, context(call.correlationId)),
          error: r.error?.slice(0, 255) ?? null,
          durationMs: r.durationMs,
          completedAt: deps.now(),
        })
        .where(eq(bseRequests.correlationId, call.correlationId));
    },
  };
}
