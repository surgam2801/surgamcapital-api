// What the exchange needs to know about an investor beyond KYC: occupation, income, address and the
// FATCA answers. Stored in our own neutral codes; the exchange layer translates them, so a change
// of exchange never touches this file.
//
//   GET /investors/me/exchange-profile/options   choices for each field
//   GET /investors/me/exchange-profile           the saved answers, or { profile: null }
//   PUT /investors/me/exchange-profile           save (replaces the earlier answers)
import { eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { investorExchangeProfiles, investorProfiles } from "../../drizzle/schema";
import { audit } from "./audit";
import { capabilitiesOf } from "./capabilities";
import { me, requireAuth, type Identity } from "./auth";
import { isDuplicate, type Conn } from "./db";
import type { Deps } from "./deps";
import { ApiError, handle, invalid, parse } from "./http";
import { requireKyc } from "./investors";

type Row = typeof investorExchangeProfiles.$inferSelect;

export const OCCUPATIONS = {
  BUSINESS: "Business",
  SERVICE: "Salaried",
  PROFESSIONAL: "Professional",
  AGRICULTURE: "Agriculture",
  RETIRED: "Retired",
  HOUSEWIFE: "Homemaker",
  STUDENT: "Student",
  OTHER: "Other",
} as const;

export const INCOME_SLABS = {
  BELOW_1_LAKH: "Below ₹1 lakh",
  "1_TO_5_LAKH": "₹1 to 5 lakh",
  "5_TO_10_LAKH": "₹5 to 10 lakh",
  "10_TO_25_LAKH": "₹10 to 25 lakh",
  "25_LAKH_TO_1_CRORE": "₹25 lakh to 1 crore",
  ABOVE_1_CRORE: "Above ₹1 crore",
} as const;

export const SOURCES_OF_WEALTH = {
  // Exactly the eight sources BSE accepts (File Structures Rev 4.8, "Source of Wealth").
  SALARY: "Salary",
  BUSINESS_INCOME: "Business income",
  GIFT: "Gift",
  ANCESTRAL_PROPERTY: "Ancestral property",
  RENTAL_INCOME: "Rental income",
  PRIZE_MONEY: "Prize money",
  ROYALTY: "Royalty",
  OTHER: "Other",
} as const;

export const PEP_STATUSES = {
  NO: "No",
  YES: "Yes, I am politically exposed",
  RELATIVE: "I am a close relative of a politically exposed person",
} as const;

// Two-letter state codes the exchange uses (BSE StAR MF masters).
export const STATES = {
  AN: "Andaman & Nicobar", AP: "Andhra Pradesh", AR: "Arunachal Pradesh", AS: "Assam", BH: "Bihar", CH: "Chandigarh",
  CG: "Chhattisgarh", DN: "Dadra and Nagar Haveli", DD: "Daman and Diu", ND: "Delhi", GO: "Goa", GU: "Gujarat",
  HA: "Haryana", HP: "Himachal Pradesh", JM: "Jammu & Kashmir", JK: "Jharkhand", KA: "Karnataka", KE: "Kerala",
  LD: "Lakshadweep", MP: "Madhya Pradesh", MA: "Maharashtra", MN: "Manipur", ME: "Meghalaya", MI: "Mizoram",
  NA: "Nagaland", OR: "Odisha", PO: "Puducherry", PU: "Punjab", RA: "Rajasthan", SI: "Sikkim", TN: "Tamil Nadu",
  TG: "Telangana", TR: "Tripura", UP: "Uttar Pradesh", UC: "Uttarakhand", WB: "West Bengal",
} as const;

const keys = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const options = <T extends Record<string, string>>(o: T) => Object.entries(o).map(([code, label]) => ({ code, label }));
const text = (label: string, max: number) => z.string().trim().min(1, `Enter ${label}.`).max(max, `${label[0].toUpperCase()}${label.slice(1)} can be at most ${max} characters.`);
// The exchange accepts letters, digits and a few marks in address fields.
const addressText = (label: string, max: number) => text(label, max).regex(/^[A-Za-z0-9 .,/#&()'\-]+$/, `${label[0].toUpperCase()}${label.slice(1)} has a character that is not allowed.`);

const input = z.object({
  occupation: z.enum(keys(OCCUPATIONS), "Choose your occupation."),
  incomeSlab: z.enum(keys(INCOME_SLABS), "Choose your yearly income."),
  sourceOfWealth: z.enum(keys(SOURCES_OF_WEALTH), "Choose your source of wealth."),
  pepStatus: z.enum(keys(PEP_STATUSES), "Say whether you are politically exposed."),
  birthPlace: addressText("your place of birth", 40),
  addressLine1: addressText("your address", 40),
  addressLine2: addressText("address line 2", 40).nullish(),
  addressLine3: addressText("address line 3", 40).nullish(),
  city: addressText("your city", 35),
  stateCode: z.enum(keys(STATES), "Choose your state."),
  pincode: z.string().trim().regex(/^[1-9]\d{5}$/, "Enter a valid 6-digit PIN code."),
  ckycNumber: z.string().trim().regex(/^\d{14}$/, "A CKYC number has 14 digits.").nullish(),
  // Resident Indians only for now: born in India, taxed only in India. NRIs need more details.
  bornInIndia: z.literal(true, "Only investors born in India can continue for now."),
  taxResidentOnlyInIndia: z.literal(true, "Only investors who pay tax only in India can continue for now."),
  fatcaConfirmed: z.literal(true, "Please confirm your tax residency declaration."),
});

function view(r: Row) {
  return {
    occupation: r.occupation,
    incomeSlab: r.incomeSlab,
    sourceOfWealth: r.sourceOfWealth,
    pepStatus: r.pepStatus,
    birthPlace: r.birthPlace,
    address: { line1: r.addressLine1, line2: r.addressLine2, line3: r.addressLine3, city: r.city, stateCode: r.stateCode, pincode: r.pincode, country: r.country },
    ckycNumber: r.ckycNumber,
    fatcaConfirmedAt: r.fatcaConfirmedAt.toISOString(),
  };
}

/** True once the investor has given everything an exchange registration needs from this step. */
export async function hasExchangeProfile(db: Conn, investorId: number): Promise<boolean> {
  const [row] = await db.select({ id: investorExchangeProfiles.id }).from(investorExchangeProfiles).where(eq(investorExchangeProfiles.investorId, investorId));
  return Boolean(row);
}

/** Refuses the action when the exchange needs the About you details and the investor has not given them. */
export async function requireClientProfile(deps: Deps, investorId: number): Promise<void> {
  if (!capabilitiesOf(deps).requiresClientProfile) return;
  if (!(await hasExchangeProfile(deps.db, investorId))) throw new ApiError(409, "PROFILE_INCOMPLETE", "Tell us a little more about you before you invest. It takes a minute.");
}

async function current(deps: Deps, id: Identity) {
  const [row] = await deps.db.select().from(investorExchangeProfiles).where(eq(investorExchangeProfiles.investorId, id.investorId));
  return { profile: row ? view(row) : null };
}

async function save(deps: Deps, id: Identity, b: z.infer<typeof input>) {
  await requireKyc(deps.db, id.userId);
  const values = {
    occupation: b.occupation,
    incomeSlab: b.incomeSlab,
    sourceOfWealth: b.sourceOfWealth,
    pepStatus: b.pepStatus,
    birthPlace: b.birthPlace,
    birthCountry: "IN",
    taxResidencyCountry: "IN",
    addressLine1: b.addressLine1,
    addressLine2: b.addressLine2 ?? null,
    addressLine3: b.addressLine3 ?? null,
    city: b.city,
    stateCode: b.stateCode,
    pincode: b.pincode,
    country: "IN",
    ckycNumber: b.ckycNumber ?? null,
    fatcaConfirmedAt: deps.now(),
  };
  if (b.addressLine3 && !b.addressLine2) throw invalid("Fill address line 2 before line 3.");
  await deps.db.transaction(async (tx) => {
    // Locks this investor, so two saves cannot both insert.
    await tx.select({ id: investorProfiles.id }).from(investorProfiles).where(eq(investorProfiles.id, id.investorId)).for("update");
    const [existing] = await tx.select({ id: investorExchangeProfiles.id }).from(investorExchangeProfiles).where(eq(investorExchangeProfiles.investorId, id.investorId));
    if (existing) await tx.update(investorExchangeProfiles).set(values).where(eq(investorExchangeProfiles.id, existing.id));
    else await tx.insert(investorExchangeProfiles).values({ investorId: id.investorId, ...values });
    await tx.update(investorProfiles).set({ pepFlag: b.pepStatus !== "NO" }).where(eq(investorProfiles.id, id.investorId));
    await audit(tx, id, "EXCHANGE_PROFILE_SAVED", "investor_exchange_profiles", id.investorId, { occupation: b.occupation, incomeSlab: b.incomeSlab, pepStatus: b.pepStatus, stateCode: b.stateCode });
  }).catch((err) => {
    if (isDuplicate(err)) throw invalid("Your details are being saved. Try again.");
    throw err;
  });
  return current(deps, id);
}

export function exchangeProfileRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/options", handle(async () => ({
    occupations: options(OCCUPATIONS),
    incomeSlabs: options(INCOME_SLABS),
    sourcesOfWealth: options(SOURCES_OF_WEALTH),
    pepStatuses: options(PEP_STATUSES),
    states: options(STATES),
  })));
  r.get("/", handle((req) => current(deps, me(req))));
  r.put("/", handle((req) => save(deps, me(req), parse(input, req.body))));
  return r;
}
