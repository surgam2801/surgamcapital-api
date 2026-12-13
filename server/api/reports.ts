import { and, eq, gte, lte } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { folios, schemes, transactions } from "../../drizzle/schema";
import { me, requireAuth } from "./auth";
import { istDate } from "./dates";
import type { Deps } from "./deps";
import { assetClass } from "./fundData";
import { ApiError, handle, invalid, parse } from "./http";
import { loadHeld } from "./portfolio";

const LINK_SECONDS = 10 * 60;
const AUDIENCE = "report-download";
type ReportType = "CAPITAL_GAINS" | "STATEMENT";

export function financialYear(text: string | undefined, today: string): { label: string; from: string; to: string } {
  const [y, m] = today.split("-").map(Number);
  const start = text ? Number(text.slice(0, 4)) : m >= 4 ? y : y - 1;
  const label = `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
  if (text && text !== label) throw invalid("The financial year must look like 2026-27.");
  return { label, from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

/** A leading = + - @ would run as a formula when the file is opened in a spreadsheet. */
function cell(v: string | number | null): string {
  if (v === null) return "";
  if (typeof v === "number") return String(v);
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const toCsv = (rows: (string | number | null)[][]) => `﻿${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;

async function capitalGains(deps: Deps, investorId: number, fy: ReturnType<typeof financialYear>): Promise<string> {
  const held = await loadHeld(deps, [{ investorId, name: "", relationship: null, self: true }]);
  const rows = held.flatMap((h) =>
    h.position.sales
      .filter((s) => s.soldOn >= fy.from && s.soldOn <= fy.to)
      .map((s) => [h.schemeRow.schemeName, h.folio, h.live ? assetClass(h.live) : null, s.boughtOn, s.soldOn, s.daysHeld, s.units, s.cost, s.proceeds, s.gain]),
  );
  return toCsv([
    [`Realised gains, financial year ${fy.label}`],
    ["For your records. Not tax advice. Whether a gain is short or long term depends on the fund and the purchase date."],
    [],
    ["Fund", "Folio", "Asset class", "Bought on", "Sold on", "Days held", "Units", "Cost (INR)", "Sale value (INR)", "Gain (INR)"],
    ...rows.sort((a, b) => String(a[4]).localeCompare(String(b[4]))),
  ]);
}

async function statement(deps: Deps, investorId: number, fy: ReturnType<typeof financialYear>): Promise<string> {
  const rows = await deps.db
    .select({ t: transactions, name: schemes.schemeName, folio: folios.folioNumber })
    .from(transactions)
    .innerJoin(schemes, eq(schemes.id, transactions.schemeId))
    .innerJoin(folios, eq(folios.id, transactions.folioId))
    .where(and(eq(transactions.investorId, investorId), gte(transactions.tradeDate, fy.from), lte(transactions.tradeDate, fy.to)))
    .orderBy(transactions.tradeDate, transactions.id);
  return toCsv([
    [`Transactions, financial year ${fy.label}`],
    [],
    ["Date", "Fund", "Folio", "Type", "Amount (INR)", "Units", "NAV"],
    ...rows.map(({ t, name, folio }) => [t.tradeDate, name, folio, t.type, Number(t.amount), Number(t.units), Number(t.nav)]),
  ]);
}

async function createLink(deps: Deps, req: Request) {
  const q = parse(z.object({ financialYear: z.string().regex(/^\d{4}-\d{2}$/, "The financial year must look like 2026-27.").optional(), type: z.enum(["CAPITAL_GAINS", "STATEMENT"]).default("CAPITAL_GAINS") }), req.query);
  const fy = financialYear(q.financialYear, istDate(deps.now()));
  const expires = Math.floor(deps.now().getTime() / 1000) + LINK_SECONDS;
  const token = await new SignJWT({ fy: fy.label, type: q.type }).setProtectedHeader({ alg: "HS256" }).setSubject(String(me(req).investorId)).setAudience(AUDIENCE).setExpirationTime(expires).sign(deps.config.jwtKey);
  return {
    url: `${deps.config.publicBaseUrl}/api/v1/reports/files/${token}`,
    fileName: fileName(q.type, fy.label),
    format: "CSV",
    financialYear: fy.label,
    expiresAt: new Date(expires * 1000).toISOString(),
  };
}

const fileName = (type: ReportType, fy: string) => `${type === "CAPITAL_GAINS" ? "capital-gains" : "transactions"}-${fy}.csv`;

/** The link works without a token, because the phone's browser opens it. It expires in minutes. */
async function download(deps: Deps, req: Request, res: Response) {
  let claims: { sub?: string; fy?: unknown; type?: unknown };
  try {
    claims = (await jwtVerify(String(req.params.token), deps.config.jwtKey, { audience: AUDIENCE, algorithms: ["HS256"], currentDate: deps.now() })).payload;
  } catch {
    throw new ApiError(410, "LINK_EXPIRED", "This download link has expired. Open the report again from the app.");
  }
  const type = claims.type as ReportType;
  const fy = financialYear(String(claims.fy), istDate(deps.now()));
  const csv = await (type === "CAPITAL_GAINS" ? capitalGains : statement)(deps, Number(claims.sub), fy);
  res
    .status(200)
    .set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName(type, fy.label)}"`, "Cache-Control": "no-store" })
    .send(csv);
}

export function reportsRouter(deps: Deps): Router {
  const r = Router();
  r.get("/tax", requireAuth(deps), handle((req) => createLink(deps, req)));
  r.get("/files/:token", handle((req, res) => download(deps, req, res)));
  return r;
}
