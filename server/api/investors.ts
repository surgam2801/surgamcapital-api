import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { bankAccounts, familyGroupMembers, investorProfiles, kycApplications, mandates, nominees, partnerProfiles, users } from "../../drizzle/schema";
import { audit } from "./audit";
import { capabilitiesOf } from "./capabilities";
import { me, requireAuth, type Identity } from "./auth";
import { encryptText, keyedHash, maskAccount, maskMobile, maskPan, reference } from "./crypto";
import { ageOn, isRealDate, istDate } from "./dates";
import { affected, insertId, isDuplicate, type Conn } from "./db";
import type { Deps } from "./deps";
import { ApiError, handle, idParam, invalid, notFound, parse } from "./http";
import { limit } from "./rateLimit";

export async function kycStatus(db: Conn, userId: number) {
  const [row] = await db.select({ status: kycApplications.status }).from(kycApplications).where(eq(kycApplications.userId, userId)).orderBy(desc(kycApplications.id)).limit(1);
  return row?.status ?? "NOT_STARTED";
}

export async function requireKyc(db: Conn, userId: number) {
  if ((await kycStatus(db, userId)) !== "COMPLETED") throw new ApiError(403, "KYC_REQUIRED", "Complete your KYC before you invest.");
}

/** The investor's own advisor, or the firm when none is assigned. */
export async function advisorFor(deps: Deps, investorId: number) {
  const [row] = await deps.db
    .select({ id: partnerProfiles.id, name: users.name, business: partnerProfiles.businessName, arn: partnerProfiles.arn, phone: partnerProfiles.phone })
    .from(investorProfiles)
    .innerJoin(partnerProfiles, eq(partnerProfiles.id, investorProfiles.partnerId))
    .leftJoin(users, eq(users.id, partnerProfiles.userId))
    .where(and(eq(investorProfiles.id, investorId), eq(partnerProfiles.status, "ACTIVE")));
  if (!row) return { partnerId: null, name: deps.config.distributor.name, arn: deps.config.distributor.arn, phone: null };
  return { partnerId: row.id, name: row.name ?? row.business, arn: row.arn, phone: row.phone };
}

export type Member = { investorId: number; name: string; relationship: string | null; self: boolean };

/** People whose portfolio this investor may see: always themselves, plus relatives who agreed. */
export async function visibleMembers(deps: Deps, id: Identity): Promise<Member[]> {
  const [own] = await deps.db.select({ name: users.name }).from(users).where(eq(users.id, id.userId));
  const self: Member = { investorId: id.investorId, name: own?.name ?? "You", relationship: "Self", self: true };
  const groups = await deps.db
    .select({ groupId: familyGroupMembers.familyGroupId })
    .from(familyGroupMembers)
    .where(and(eq(familyGroupMembers.investorId, id.investorId), eq(familyGroupMembers.accessStatus, "GRANTED")));
  if (!groups.length) return [self];
  const rows = await deps.db
    .select()
    .from(familyGroupMembers)
    .where(and(inArray(familyGroupMembers.familyGroupId, groups.map((g) => g.groupId)), eq(familyGroupMembers.accessStatus, "GRANTED")));
  const others = new Map<number, Member>();
  for (const r of rows) if (r.investorId !== id.investorId) others.set(r.investorId, { investorId: r.investorId, name: r.displayName, relationship: r.relationship, self: false });
  return [self, ...others.values()];
}

async function profile(deps: Deps, id: Identity) {
  const [row] = await deps.db.select({ user: users, investor: investorProfiles }).from(users).innerJoin(investorProfiles, eq(investorProfiles.userId, users.id)).where(eq(users.id, id.userId));
  const advisor = await advisorFor(deps, id.investorId);
  const family = await visibleMembers(deps, id);
  return {
    fullName: row.user.name,
    maskedMobile: maskMobile(row.user.mobile),
    email: row.user.email,
    kycStatus: await kycStatus(deps.db, id.userId),
    preferences: { language: row.investor.language, theme: row.investor.theme },
    familyMembers: family.map((m) => ({ memberId: String(m.investorId), name: m.name, relationship: m.relationship, self: m.self })),
    advisor: { name: advisor.name, arn: advisor.arn, phone: advisor.phone, nextReviewOn: row.investor.nextReviewOn },
  };
}

// ---------------------------------------------------------------------------
// Bank accounts and mandates
// ---------------------------------------------------------------------------

type BankRow = typeof bankAccounts.$inferSelect;
const bankName = (b: BankRow) => b.bankName ?? "Bank account";
export const bankLabel = (b: BankRow) => `${bankName(b).replace(/ Bank$/i, "")} ${b.accountNumberMasked}`;
const MANDATE_LABEL = { UPI_AUTOPAY: "UPI AutoPay", ENACH: "eNACH" } as const;

/** NOT_REQUIRED when the exchange does not need our accounts registered; otherwise SYNCED or PENDING. */
const exchangeState = (deps: Deps, b: BankRow) => (!capabilitiesOf(deps).requiresClientProfile ? "NOT_REQUIRED" : b.exchangeSyncedAt ? "SYNCED" : "PENDING");

const bankView = (deps: Deps, b: BankRow) => ({
  id: String(b.id),
  bankName: bankName(b),
  maskedAccount: b.accountNumberMasked,
  ifsc: b.ifscCode,
  accountType: b.accountType,
  // The bank found the account, but in another name: the app explains this differently from a wrong number.
  verificationStatus: b.pennyDropStatus === "FAILED" && b.pennyDropNameMatchScore !== null ? "MISMATCH" : b.pennyDropStatus,
  isPrimary: b.isPrimary,
  exchangeStatus: exchangeState(deps, b),
});

const bankInput = z.object({
  accountNumber: z.string().trim().regex(/^\d{9,18}$/, "Enter a valid account number (9 to 18 digits)."),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter a valid IFSC, for example HDFC0001234."),
  accountType: z.enum(["SAVINGS", "CURRENT", "NRE", "NRO"]).default("SAVINGS"),
});

async function addBank(deps: Deps, id: Identity, input: z.infer<typeof bankInput>) {
  await requireKyc(deps.db, id.userId);
  await limit(deps, "bankByUser", String(id.userId));
  const [user] = await deps.db.select({ name: users.name }).from(users).where(eq(users.id, id.userId));
  const accountHash = keyedHash(deps.config.hashKey, "bank", input.ifsc, input.accountNumber);
  const mine = eq(bankAccounts.investorId, id.investorId);
  const [existing] = await deps.db.select().from(bankAccounts).where(and(mine, eq(bankAccounts.accountHash, accountHash)));
  if (existing?.pennyDropStatus === "VERIFIED") return bankView(deps, existing);

  const check = await deps.providers.bank.verifyAccount({ accountNumber: input.accountNumber, ifsc: input.ifsc, holderName: user.name ?? "" });
  const values = {
    bankName: check.bankName,
    accountType: input.accountType,
    pennyDropStatus: check.status,
    pennyDropNameMatchScore: check.nameMatchScore === null ? null : check.nameMatchScore.toFixed(2),
  };
  const accountId = await deps.db.transaction(async (tx) => {
    // Locks this investor's accounts, so two requests cannot both become the primary.
    await tx.select({ id: investorProfiles.id }).from(investorProfiles).where(eq(investorProfiles.id, id.investorId)).for("update");
    const [primary] = await tx.select({ id: bankAccounts.id }).from(bankAccounts).where(and(mine, eq(bankAccounts.isPrimary, true), eq(bankAccounts.pennyDropStatus, "VERIFIED")));
    const isPrimary = check.status === "VERIFIED" && !primary;
    if (existing) {
      await tx.update(bankAccounts).set({ ...values, isPrimary }).where(eq(bankAccounts.id, existing.id));
      return existing.id;
    }
    return insertId(
      await tx.insert(bankAccounts).values({
        ...values,
        isPrimary,
        investorId: id.investorId,
        accountNumberEncrypted: encryptText(deps.config.encryptionKey, input.accountNumber, `bank:${id.investorId}`),
        accountNumberMasked: maskAccount(input.accountNumber.slice(-4)),
        accountHash,
        ifscCode: input.ifsc,
      }).returning({ id: bankAccounts.id }),
    );
  }).catch((err) => {
    if (isDuplicate(err)) throw new ApiError(409, "DUPLICATE_REQUEST", "This account is already being added.");
    throw err;
  });
  await audit(deps.db, id, "BANK_ACCOUNT_ADDED", "BANK_ACCOUNT", accountId, { status: check.status });
  const [row] = await deps.db.select().from(bankAccounts).where(eq(bankAccounts.id, accountId));
  return bankView(deps, row);
}

type MandateRow = typeof mandates.$inferSelect;
const mandateView = (m: MandateRow, b: BankRow) => ({
  mandateId: String(m.id),
  type: m.mandateType,
  status: m.status,
  maxAmount: Number(m.maxAmount),
  label: `${MANDATE_LABEL[m.mandateType]} · ${bankLabel(b)}`,
  authorisationUrl: m.status === "PENDING" ? m.authorisationUrl : null,
});

// NPCI allows at most ₹1,00,000 for UPI AutoPay and ₹1 crore for eNACH.
const MANDATE_LIMIT = { UPI_AUTOPAY: 100_000, ENACH: 10_000_000 };
const mandateInput = z.object({
  bankAccountId: z.string().regex(/^\d{1,9}$/, "Choose a bank account."),
  type: z.enum(["UPI_AUTOPAY", "ENACH"]),
  maxAmount: z.number().min(500, "The monthly limit must be at least ₹500."),
});

async function addMandate(deps: Deps, id: Identity, input: z.infer<typeof mandateInput>) {
  await requireKyc(deps.db, id.userId);
  const cap = MANDATE_LIMIT[input.type];
  if (input.maxAmount > cap) throw invalid(`The limit for this mandate type is ₹${cap.toLocaleString("en-IN")}.`);
  const [bank] = await deps.db.select().from(bankAccounts).where(and(eq(bankAccounts.id, Number(input.bankAccountId)), eq(bankAccounts.investorId, id.investorId)));
  if (!bank) throw notFound("That bank account");
  if (bank.pennyDropStatus !== "VERIFIED") throw new ApiError(409, "BANK_NOT_VERIFIED", "This bank account is not verified yet.");
  const { type } = input;
  if (!capabilitiesOf(deps).mandateTypes.includes(type)) throw invalid(`${MANDATE_LABEL[type]} is not available right now. ${type === "UPI_AUTOPAY" ? "Choose eNACH instead." : "Choose UPI AutoPay instead."}`);
  const result = await deps.providers.mandate.create({ reference: reference("SC-MND"), type, maxAmount: input.maxAmount });
  const mandateId = insertId(
    await deps.db.insert(mandates).values({
      investorId: id.investorId,
      bankAccountId: bank.id,
      mandateType: type,
      maxAmount: input.maxAmount.toFixed(2),
      startDate: istDate(deps.now()),
      providerRef: result.providerRef,
      umrn: result.umrn ?? null,
      authorisationUrl: result.authorisationUrl ?? null,
      status: result.status,
    }).returning({ id: mandates.id }),
  );
  await audit(deps.db, id, "MANDATE_CREATED", "MANDATE", mandateId, { type, maxAmount: input.maxAmount });
  const [row] = await deps.db.select().from(mandates).where(eq(mandates.id, mandateId));
  return mandateView(row, bank);
}

/** Called for mandate webhooks. Only a pending mandate can be approved. */
export async function applyMandateResult(deps: Deps, providerRef: string, status: "ACTIVE" | "REJECTED" | "CANCELLED", umrn?: string) {
  const from = status === "CANCELLED" ? (["PENDING", "ACTIVE", "PAUSED"] as const) : (["PENDING"] as const);
  const res = await deps.db
    .update(mandates)
    .set({ status, ...(umrn ? { umrn } : {}) })
    .where(and(eq(mandates.providerRef, providerRef), inArray(mandates.status, [...from])));
  if (affected(res) === 1) return;
  const [row] = await deps.db.select({ id: mandates.id }).from(mandates).where(eq(mandates.providerRef, providerRef));
  if (!row) throw new Error("Unknown mandate reference");
}

/** What the confirm page offers. Each option has an id to send back and a label to show. */
export async function paymentOptions(db: Conn, investorId: number) {
  const banks = await db.select().from(bankAccounts).where(and(eq(bankAccounts.investorId, investorId), eq(bankAccounts.pennyDropStatus, "VERIFIED"))).orderBy(desc(bankAccounts.isPrimary), bankAccounts.id);
  const active = await db
    .select({ m: mandates, b: bankAccounts })
    .from(mandates)
    .innerJoin(bankAccounts, eq(bankAccounts.id, mandates.bankAccountId))
    .where(and(eq(mandates.investorId, investorId), eq(mandates.status, "ACTIVE")))
    .orderBy(mandates.id);
  return {
    mandates: active.map(({ m, b }) => ({ id: `mandate:${m.id}`, label: mandateView(m, b).label, maxAmount: Number(m.maxAmount), bankAccountId: b.id, mandateId: m.id, umrn: m.umrn, method: m.mandateType })),
    methods: banks.flatMap((b) => [
      { id: `upi:${b.id}`, label: `UPI · ${bankLabel(b)}`, bankAccountId: b.id, method: "UPI" as const },
      { id: `netbanking:${b.id}`, label: `Net banking · ${bankLabel(b)}`, bankAccountId: b.id, method: "NET_BANKING" as const },
    ]),
  };
}

// ---------------------------------------------------------------------------
// Nominees
// ---------------------------------------------------------------------------

/** The database numbers nominees 1 to 3, the most a mutual fund folio takes. */
const MAX_NOMINEES = 3;
const nomineeInput = z.object({
  optOut: z.boolean().default(false),
  nominees: z
    .array(
      z.object({
        fullName: z.string().trim().min(2, "Enter the nominee's full name.").max(200),
        relationship: z.string().trim().min(2, "Enter the nominee's relationship to you.").max(40),
        dateOfBirth: z.string().refine(isRealDate, "Enter the nominee's date of birth."),
        sharePct: z.number().gt(0, "Each nominee needs a share above 0%.").max(100),
        guardianName: z.string().trim().min(2).max(200).nullish(),
        // Optional. Leave it out to keep the PAN already saved for the same person.
        pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Enter a valid PAN, for example ABCDE1234F.").nullish(),
      }),
    )
    .max(MAX_NOMINEES, `You can add up to ${MAX_NOMINEES} nominees.`)
    .default([]),
});

/** The investor's nominees now, for all folios: their rows, or the one row that says they chose none. */
const current = (investorId: number) => and(eq(nominees.investorId, investorId), isNull(nominees.folioId), isNull(nominees.removedAt));

export async function nomineeState(db: Conn, investorId: number) {
  const rows = await db.select().from(nominees).where(current(investorId)).orderBy(nominees.position);
  return {
    optedOut: rows.some((n) => n.optOut),
    nominees: rows
      .filter((n) => !n.optOut)
      .map((n) => ({ id: String(n.id), fullName: n.name ?? "", relationship: n.relationship ?? "Other", dateOfBirth: n.dateOfBirth, sharePct: Number(n.allocationPct), isMinor: n.isMinor, guardianName: n.guardianName, panMasked: n.panMasked })),
  };
}

async function saveNominees(deps: Deps, id: Identity, input: z.infer<typeof nomineeInput>) {
  if (input.optOut && input.nominees.length) throw invalid("Either add nominees or opt out, not both.");
  if (!input.optOut && !input.nominees.length) throw invalid("Add a nominee, or choose to opt out.");
  const today = istDate(deps.now());
  const previous = await deps.db.select().from(nominees).where(current(id.investorId));
  const panContext = `nominee-pan:${id.investorId}`;
  const rows = input.nominees.map((n, i) => {
    if (n.dateOfBirth > today) throw invalid("A date of birth cannot be in the future.");
    const isMinor = ageOn(n.dateOfBirth, today) < 18;
    if (isMinor && !n.guardianName) throw invalid(`${n.fullName} is under 18 and needs a guardian.`);
    // A PAN that is not sent again stays with the same person (same name and date of birth).
    const kept = n.pan ? undefined : previous.find((p) => p.name === n.fullName && p.dateOfBirth === n.dateOfBirth && p.idDocumentType === "PAN");
    const pan = n.pan ? { panEncrypted: encryptText(deps.config.encryptionKey, n.pan, panContext), panMasked: maskPan(n.pan) } : { panEncrypted: kept?.panEncrypted ?? null, panMasked: kept?.panMasked ?? null };
    const idDocumentType = pan.panEncrypted ? ("PAN" as const) : null;
    return { investorId: id.investorId, position: i + 1, idDocumentType, name: n.fullName, relationship: n.relationship, dateOfBirth: n.dateOfBirth, allocationPct: n.sharePct.toFixed(2), isMinor, guardianName: isMinor ? n.guardianName! : null, ...pan };
  });
  // Added up in hundredths, so 33.33 + 33.33 + 33.34 is exactly 100.
  if (rows.length && rows.reduce((sum, r) => sum + Math.round(Number(r.allocationPct) * 100), 0) !== 10_000) throw invalid("Nominee shares must add up to 100%.");
  await deps.db.transaction(async (tx) => {
    await tx.select({ id: investorProfiles.id }).from(investorProfiles).where(eq(investorProfiles.id, id.investorId)).for("update");
    await tx.update(nominees).set({ removedAt: deps.now() }).where(current(id.investorId));
    await tx.insert(nominees).values(input.optOut ? [{ investorId: id.investorId, optOut: true }] : rows);
    await audit(tx, id, input.optOut ? "NOMINEE_OPT_OUT" : "NOMINEES_SAVED", "INVESTOR_PROFILE", id.investorId, rows);
  });
  return nomineeState(deps.db, id.investorId);
}

export function investorsRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/", handle((req) => profile(deps, me(req))));
  r.put("/preferences", handle(async (req) => {
    const b = parse(z.object({ language: z.enum(["en", "hi", "mr"]).optional(), theme: z.enum(["light", "dark", "rose"]).optional() }), req.body);
    if (!b.language && !b.theme) throw invalid("Choose a language or a theme.");
    const [saved] = await deps.db.update(investorProfiles).set(b).where(eq(investorProfiles.id, me(req).investorId)).returning({ language: investorProfiles.language, theme: investorProfiles.theme });
    return saved;
  }));
  r.get("/bank-accounts", handle(async (req) => {
    const rows = await deps.db.select().from(bankAccounts).where(eq(bankAccounts.investorId, me(req).investorId)).orderBy(desc(bankAccounts.isPrimary), bankAccounts.id);
    return { items: rows.map((b) => bankView(deps, b)) };
  }));
  r.post("/bank-accounts", handle((req) => addBank(deps, me(req), parse(bankInput, req.body)), 201));
  r.get("/mandates", handle(async (req) => {
    const rows = await deps.db.select({ m: mandates, b: bankAccounts }).from(mandates).innerJoin(bankAccounts, eq(bankAccounts.id, mandates.bankAccountId)).where(eq(mandates.investorId, me(req).investorId)).orderBy(mandates.id);
    return { items: rows.map(({ m, b }) => mandateView(m, b)) };
  }));
  r.post("/mandates", handle((req) => addMandate(deps, me(req), parse(mandateInput, req.body)), 201));
  r.get("/mandates/:id", handle(async (req) => {
    const [row] = await deps.db.select({ m: mandates, b: bankAccounts }).from(mandates).innerJoin(bankAccounts, eq(bankAccounts.id, mandates.bankAccountId)).where(and(eq(mandates.id, idParam(req, "That mandate")), eq(mandates.investorId, me(req).investorId)));
    if (!row) throw notFound("That mandate");
    return mandateView(row.m, row.b);
  }));
  r.get("/nominees", handle((req) => nomineeState(deps.db, me(req).investorId)));
  r.put("/nominees", handle((req) => saveNominees(deps, me(req), parse(nomineeInput, req.body))));
  return r;
}
