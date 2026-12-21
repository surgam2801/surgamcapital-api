import { and, desc, eq, inArray } from "drizzle-orm";
import { Router, type Request } from "express";
import multer from "multer";
import { z } from "zod";
import { dpdpConsentStore, investorProfiles, kycApplications, kycDocuments, kycStatusHistory, users } from "../../drizzle/schema";
import { audit, requestInfo, type RequestInfo } from "./audit";
import { me, requireAuth, type Identity } from "./auth";
import { decryptText, encryptText, keyedHash, maskPan, reference, sha256, uuid } from "./crypto";
import { affected, isDuplicate, type Conn } from "./db";
import type { Deps } from "./deps";
import { ApiError, handle, idParam, invalid, notFound, parse } from "./http";
import type { IdentityDetails } from "./providers/types";
import { limit } from "./rateLimit";

type Application = typeof kycApplications.$inferSelect;
type Status = Application["status"];

const CONSENT_VERSION = "kyc-v1";
const MAX_OTP_ATTEMPTS = 5;
const panContext = (applicationId: number) => `kyc-pan:${applicationId}`;
const detailsContext = (applicationId: number) => `kyc-details:${applicationId}`;

function view(deps: Deps, a: Application) {
  return {
    applicationId: String(a.id),
    applicationReference: a.reference,
    status: a.status,
    maskedPan: a.panMasked,
    maskedAadhaar: a.aadhaarLast4 ? `XXXX XXXX ${a.aadhaarLast4}` : null,
    otpSentTo: a.otpSentTo,
    details: a.detailsEncrypted ? (JSON.parse(decryptText(deps.config.encryptionKey, a.detailsEncrypted, detailsContext(a.id))) as IdentityDetails) : null,
    submittedAt: a.submittedAt?.toISOString() ?? null,
    rejectionReason: a.rejectionReason,
  };
}

async function load(db: Conn, where: { id: number; userId: number } | { userId: number }): Promise<Application | null> {
  const mine = eq(kycApplications.userId, where.userId);
  const [row] = await db.select().from(kycApplications).where("id" in where ? and(mine, eq(kycApplications.id, where.id)) : mine).orderBy(desc(kycApplications.id)).limit(1);
  return row ?? null;
}

const wrongStep = () => new ApiError(409, "INVALID_STATE", "This step is not available right now. Go back to KYC and continue from there.");

/** Where the whole application stands, kept next to the KYC step. */
const stageOf = (s: Status): Application["stage"] => (s === "COMPLETED" ? "APPROVED" : s === "REJECTED" ? "REJECTED" : s === "UNDER_REVIEW" ? "SUBMITTED" : "DRAFT");

/** Moves the application on only if nobody else moved it first. */
async function move(db: Conn, a: Application, to: Status, set: Partial<typeof kycApplications.$inferInsert> = {}, reason?: string): Promise<Application> {
  const res = await db.update(kycApplications).set({ ...set, status: to, stage: stageOf(to) }).where(and(eq(kycApplications.id, a.id), eq(kycApplications.status, a.status)));
  if (affected(res) !== 1) throw wrongStep();
  if (a.status !== to) await db.insert(kycStatusHistory).values({ applicationId: a.id, fromStatus: a.status, toStatus: to, reason: reason ?? null });
  return (await load(db, { id: a.id, userId: a.userId }))!;
}

async function startOrResume(deps: Deps, id: Identity): Promise<Application> {
  let a = await load(deps.db, { userId: id.userId });
  if (!a) {
    a = await deps.db.transaction(async (tx) => {
      // One at a time per investor, so a double tap does not start two applications.
      await tx.select({ id: investorProfiles.id }).from(investorProfiles).where(eq(investorProfiles.id, id.investorId)).for("update");
      const mine = { userId: id.userId };
      const there = await load(tx, mine);
      if (there) return there;
      await tx.insert(kycApplications).values({ reference: reference("SC-KYC"), userId: id.userId });
      return (await load(tx, mine))!;
    });
  }
  return a.status === "UNDER_REVIEW" ? checkReview(deps, a) : a;
}

const startInput = z.object({
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Enter a valid PAN, for example ABCDE1234F."),
  aadhaarNumber: z.string().transform((v) => v.replace(/\s/g, "")).pipe(z.string().regex(/^[2-9][0-9]{11}$/, "Enter a valid 12-digit Aadhaar number.")),
  consent: z.literal(true, "Your consent is needed to check your KYC."),
});

async function start(deps: Deps, id: Identity, a: Application, input: z.infer<typeof startInput>, info: RequestInfo): Promise<Application> {
  // Starting again is allowed until the application is submitted, or after a rejection.
  if (a.status === "UNDER_REVIEW" || a.status === "COMPLETED") throw wrongStep();
  await limit(deps, "kycStartByUser", String(id.userId));
  const panHash = keyedHash(deps.config.hashKey, "pan", input.pan);
  const [taken] = await deps.db.select({ userId: investorProfiles.userId }).from(investorProfiles).where(eq(investorProfiles.panHash, panHash));
  if (taken && taken.userId !== id.userId) throw panTaken();

  await deps.db.insert(dpdpConsentStore).values({ userId: id.userId, purpose: "KYC_VERIFICATION", consentGiven: true, givenAt: deps.now(), version: CONSENT_VERSION, ipAddress: info.ip ?? null, userAgent: info.userAgent ?? null });
  const [user] = await deps.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, id.userId));
  const common = {
    panEncrypted: encryptText(deps.config.encryptionKey, input.pan, panContext(a.id)),
    panMasked: maskPan(input.pan),
    panHash,
    aadhaarLast4: input.aadhaarNumber.slice(-4),
    otpAttempts: 0,
    rejectionReason: null,
    submittedAt: null,
    decidedAt: null,
  };
  const found = await deps.providers.kyc.lookup({ pan: input.pan, mobile: user.mobile });
  if (found.found && found.identityMatched && found.details) {
    const detailsEncrypted = encryptText(deps.config.encryptionKey, JSON.stringify(found.details), detailsContext(a.id));
    return complete(deps, a, { ...common, detailsEncrypted, otpSentTo: null }, "Existing KYC found");
  }
  const otp = await deps.providers.kyc.startAadhaarOtp({ aadhaarNumber: input.aadhaarNumber });
  return move(deps.db, a, "OTP_SENT", { ...common, detailsEncrypted: null, providerRef: otp.providerRef, otpSentTo: otp.otpSentTo });
}

const panTaken = () => new ApiError(409, "PAN_ALREADY_REGISTERED", "This PAN is already linked to another account. Contact support for help.");

/** Records the verified identity. From here on the investor can place orders. */
async function complete(deps: Deps, a: Application, set: Partial<typeof kycApplications.$inferInsert>, reason: string): Promise<Application> {
  try {
    return await deps.db.transaction(async (tx) => {
      const done = await move(tx, a, "COMPLETED", { ...set, decidedAt: deps.now() }, reason);
      const details = view(deps, done).details;
      if (!details || !done.panEncrypted) throw new Error("KYC finished without identity details");
      await tx
        .update(investorProfiles)
        .set({
          fullName: details.fullName,
          panHash: done.panHash,
          kraStatus: "VALIDATED",
          dateOfBirth: details.dateOfBirth,
          gender: details.gender,
        })
        .where(eq(investorProfiles.userId, a.userId));
      await tx.update(users).set({ name: details.fullName }).where(eq(users.id, a.userId));
      await audit(tx, { userId: a.userId, role: "INVESTOR" }, "KYC_COMPLETED", "ONBOARDING_APPLICATION", a.id, { reason });
      return done;
    });
  } catch (err) {
    if (isDuplicate(err)) throw panTaken();
    throw err;
  }
}

async function verifyOtp(deps: Deps, a: Application, otp: string): Promise<Application> {
  if (a.status !== "OTP_SENT" || !a.providerRef) throw wrongStep();
  if (a.otpAttempts >= MAX_OTP_ATTEMPTS) throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Start KYC again to get a new code.");
  const counted = await deps.db.update(kycApplications).set({ otpAttempts: a.otpAttempts + 1 }).where(and(eq(kycApplications.id, a.id), eq(kycApplications.otpAttempts, a.otpAttempts)));
  if (affected(counted) !== 1) throw wrongStep();
  const result = await deps.providers.kyc.verifyAadhaarOtp(a.providerRef, otp);
  if (!result.ok) throw new ApiError(400, "INVALID_OTP", "That verification code is incorrect. Try again.");
  return move(deps.db, a, "SELFIE_REQUIRED", { detailsEncrypted: encryptText(deps.config.encryptionKey, JSON.stringify(result.details), detailsContext(a.id)) });
}

async function resendOtp(deps: Deps, id: Identity, a: Application): Promise<Application> {
  if (a.status !== "OTP_SENT" || !a.providerRef) throw wrongStep();
  await limit(deps, "kycStartByUser", String(id.userId));
  const { otpSentTo } = await deps.providers.kyc.resendAadhaarOtp(a.providerRef);
  return move(deps.db, a, "OTP_SENT", { otpSentTo, otpAttempts: 0 });
}

const isJpeg = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPng = (b: Buffer) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

async function selfie(deps: Deps, a: Application, photo: Buffer | undefined): Promise<Application> {
  if (!["SELFIE_REQUIRED", "READY_TO_SUBMIT"].includes(a.status) || !a.providerRef) throw wrongStep();
  if (!photo?.length) throw invalid("Take a photo first.");
  if (!isJpeg(photo) && !isPng(photo)) throw invalid("The photo must be a JPEG or PNG image.");
  const match = await deps.providers.kyc.matchFace(a.providerRef, photo);
  if (!match.matched) throw new ApiError(422, "FACE_NOT_MATCHED", "We could not match your photo. Try again in good light, facing the camera.");
  const fileKey = uuid();
  await deps.providers.files.put(fileKey, photo);
  const { next, replaced } = await deps.db.transaction(async (tx) => {
    const moved = await move(tx, a, "READY_TO_SUBMIT");
    const old = await tx.delete(kycDocuments).where(and(eq(kycDocuments.applicationId, a.id), eq(kycDocuments.type, "SELFIE"))).returning({ key: kycDocuments.fileKey });
    await tx.insert(kycDocuments).values({ applicationId: a.id, type: "SELFIE", fileKey, sha256: sha256(photo), matchScore: match.score.toFixed(2) });
    return { next: moved, replaced: old };
  });
  for (const { key } of replaced) await deps.providers.files.remove(key);
  return next;
}

async function submit(deps: Deps, a: Application): Promise<Application> {
  if (a.status === "UNDER_REVIEW" || a.status === "COMPLETED") return a; // pressed twice
  if (a.status !== "READY_TO_SUBMIT" || !a.providerRef) throw wrongStep();
  await deps.providers.kyc.submit(a.providerRef);
  return move(deps.db, a, "UNDER_REVIEW", { submittedAt: deps.now() });
}

async function checkReview(deps: Deps, a: Application): Promise<Application> {
  if (!a.providerRef || !a.submittedAt) return a;
  try {
    const r = await deps.providers.kyc.reviewStatus(a.providerRef, a.submittedAt);
    return r.status === "PENDING" ? a : await decide(deps, a, r.status, r.reason);
  } catch (err) {
    // The investor can still see "under review"; a webhook or the next refresh will catch up.
    console.error(`[api/v1] KYC status check failed: ${(err as Error).message}`);
    return (await load(deps.db, { id: a.id, userId: a.userId }))!;
  }
}

async function decide(deps: Deps, a: Application, status: "APPROVED" | "REJECTED", reason?: string): Promise<Application> {
  if (status === "APPROVED") return complete(deps, a, {}, "Approved by the KYC provider");
  const rejectionReason = (reason ?? "Your KYC could not be approved. Please try again.").slice(0, 500);
  return move(deps.db, a, "REJECTED", { rejectionReason, decidedAt: deps.now() }, rejectionReason);
}

/** Called for KYC webhooks. A repeat after the decision does nothing. */
export async function applyKycDecision(deps: Deps, providerRef: string, status: "APPROVED" | "REJECTED", reason?: string) {
  const [a] = await deps.db.select().from(kycApplications).where(eq(kycApplications.providerRef, providerRef)).orderBy(desc(kycApplications.id)).limit(1);
  if (!a) throw new Error("Unknown KYC reference");
  if (a.status === "UNDER_REVIEW") await decide(deps, a, status, reason);
}

/** Background check, for decisions that arrive without a webhook. */
export async function refreshReviews(deps: Deps) {
  const rows = await deps.db.select().from(kycApplications).where(inArray(kycApplications.status, ["UNDER_REVIEW"])).limit(100);
  for (const a of rows) await checkReview(deps, a);
}

export function kycRouter(deps: Deps): Router {
  const r = Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5 } });
  r.use(requireAuth(deps));
  const step = (fn: (req: Request, a: Application) => Promise<Application>) =>
    handle(async (req) => {
      const a = await load(deps.db, { id: idParam(req, "That KYC application"), userId: me(req).userId });
      if (!a) throw notFound("That KYC application");
      return view(deps, await fn(req, a));
    });
  r.post("/", handle(async (req) => view(deps, await startOrResume(deps, me(req)))));
  r.post("/:id/kyc/start", step((req, a) => start(deps, me(req), a, parse(startInput, req.body), requestInfo(req))));
  r.post("/:id/kyc/verify-otp", step((req, a) => verifyOtp(deps, a, parse(z.object({ otp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code.") }), req.body).otp)));
  r.post("/:id/kyc/resend-otp", step((req, a) => resendOtp(deps, me(req), a)));
  r.post("/:id/kyc/selfie", upload.single("photo"), step((req, a) => selfie(deps, a, req.file?.buffer)));
  r.post("/:id/kyc/submit", step((_req, a) => submit(deps, a)));
  return r;
}
