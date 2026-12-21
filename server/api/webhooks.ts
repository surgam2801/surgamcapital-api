// Provider callbacks, in our own neutral format. When a provider is chosen, translate its payload
// and signature into this shape here; the functions that apply each event stay the same.
//
//   POST /api/v1/webhooks/{provider}
//   X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
//   { "id": "evt_1", "type": "payment.succeeded", "data": { ... } }
//
// The secret is WEBHOOK_SECRET_<PROVIDER>. A provider without a secret gets a 404.
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { raw, Router, type Request } from "express";
import { z } from "zod";
import { providerEvents } from "../../drizzle/schema";
import { encryptText } from "./crypto";
import { isRealDate } from "./dates";
import type { Deps } from "./deps";
import { ApiError, handle, notFound, parse } from "./http";
import { applyMandateResult } from "./investors";
import { applyKycDecision } from "./kyc";
import { applyAllotment, applyPaymentResult, applyRejection } from "./settlement";

const TOLERANCE_SECONDS = 5 * 60;
const MAX_PAYLOAD = "200kb";

const ref = z.string().min(1).max(128);
const reason = z.string().max(500).optional();
const EVENTS = {
  "payment.succeeded": { schema: z.object({ reference: ref, amount: z.number().positive() }), apply: (deps: Deps, d: { reference: string; amount: number }) => applyPaymentResult(deps, d.reference, "SUCCESS", { amount: d.amount }) },
  "payment.failed": { schema: z.object({ reference: ref, reason }), apply: (deps: Deps, d: { reference: string; reason?: string }) => applyPaymentResult(deps, d.reference, "FAILED", { reason: d.reason }) },
  "mandate.active": { schema: z.object({ providerRef: ref, umrn: z.string().max(40).optional() }), apply: (deps: Deps, d: { providerRef: string; umrn?: string }) => applyMandateResult(deps, d.providerRef, "ACTIVE", d.umrn) },
  "mandate.rejected": { schema: z.object({ providerRef: ref }), apply: (deps: Deps, d: { providerRef: string }) => applyMandateResult(deps, d.providerRef, "REJECTED") },
  "mandate.cancelled": { schema: z.object({ providerRef: ref }), apply: (deps: Deps, d: { providerRef: string }) => applyMandateResult(deps, d.providerRef, "CANCELLED") },
  "order.rejected": { schema: z.object({ orderNumber: ref, reason: z.string().min(1).max(500) }), apply: (deps: Deps, d: { orderNumber: string; reason: string }) => applyRejection(deps, d.orderNumber, d.reason) },
  "order.allotted": {
    schema: z.object({
      orderNumber: ref,
      folioNumber: z.string().min(1).max(40),
      units: z.number().positive(),
      nav: z.number().positive(),
      amount: z.number().positive(),
      tradeDate: z.string().refine(isRealDate),
      sourceRef: ref,
    }),
    // Same source as polling, so an allotment reported both ways is recorded once.
    apply: (deps: Deps, d: { orderNumber: string; folioNumber: string; units: number; nav: number; amount: number; tradeDate: string; sourceRef: string }) => applyAllotment(deps, d.orderNumber, "EXCHANGE", d),
  },
  "kyc.approved": { schema: z.object({ providerRef: ref }), apply: (deps: Deps, d: { providerRef: string }) => applyKycDecision(deps, d.providerRef, "APPROVED") },
  "kyc.rejected": { schema: z.object({ providerRef: ref, reason }), apply: (deps: Deps, d: { providerRef: string; reason?: string }) => applyKycDecision(deps, d.providerRef, "REJECTED", d.reason) },
} as const;

export function signWebhook(secret: string, body: string, seconds: number): string {
  return `t=${seconds},v1=${crypto.createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex")}`;
}

function verifySignature(deps: Deps, secret: string, header: string, body: string) {
  const seconds = Number(/(?:^|,)t=(\d{1,12})(?:,|$)/.exec(header)?.[1] ?? NaN);
  const fresh = Math.abs(deps.now().getTime() / 1000 - seconds) <= TOLERANCE_SECONDS;
  const expected = Buffer.from(signWebhook(secret, body, seconds));
  const given = Buffer.from(header);
  if (!fresh || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new ApiError(401, "INVALID_SIGNATURE", "The signature is not valid.");
}

async function receive(deps: Deps, req: Request) {
  const provider = String(req.params.provider).toLowerCase();
  const secret = deps.config.webhookSecrets[provider];
  if (!secret) throw notFound("That provider");
  const body = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  verifySignature(deps, secret, String(req.headers["x-signature"] ?? ""), body);

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new ApiError(400, "VALIDATION_ERROR", "The request is not valid JSON.");
  }
  const event = parse(z.object({ id: ref, type: z.string().max(64), data: z.unknown() }), json);

  const key = and(eq(providerEvents.provider, provider), eq(providerEvents.externalEventId, event.id));
  await deps.db
    .insert(providerEvents)
    .values({ provider, externalEventId: event.id, eventType: event.type, signatureValid: true, payloadJson: {}, payloadEncrypted: encryptText(deps.config.encryptionKey, body, `event:${provider}:${event.id}`) }).onConflictDoNothing();
  const [row] = await deps.db.select().from(providerEvents).where(key);
  if (row.processedAt) return { received: true, duplicate: true };

  const known = EVENTS[event.type as keyof typeof EVENTS];
  try {
    // Types we do not use are stored and acknowledged, so the provider stops resending them.
    if (known) await (known.apply as (deps: Deps, data: unknown) => Promise<void>)(deps, parse(known.schema, event.data));
    await deps.db.update(providerEvents).set({ processedAt: deps.now(), error: known ? null : "Unknown event type" }).where(key);
  } catch (err) {
    await deps.db.update(providerEvents).set({ error: (err as Error).message.slice(0, 500) }).where(key);
    if (err instanceof ApiError) throw err;
    console.error(`[api/v1] event ${row.id} (${event.type}) failed: ${(err as Error).message}`);
    // Anything but a 2xx makes the provider send it again.
    throw new ApiError(500, "EVENT_NOT_PROCESSED", "The event was stored but could not be processed.");
  }
  return { received: true, duplicate: false };
}

export function webhooksRouter(deps: Deps): Router {
  const r = Router();
  r.post("/:provider", raw({ type: () => true, limit: MAX_PAYLOAD }), handle((req) => receive(deps, req)));
  return r;
}
