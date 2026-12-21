// Expense ratios and fund sizes from AMFI's public pages. Neither is in the NAV file.
// Sources: https://www.amfiindia.com/ter-of-mf-schemes and https://www.amfiindia.com/aum-data/average-aum
// AMFI limits how fast it may be called, so each is read as one download, not page by page.
// Every function throws when AMFI does not answer with usable data.
import zlib from "node:zlib";

const AMFI_API = process.env.AMFI_API_URL ?? "https://www.amfiindia.com/api";

async function download(path: string): Promise<Response> {
  const res = await fetch(`${AMFI_API}/${path}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`AMFI responded ${res.status} for ${path.split("?")[0]}`);
  return res;
}

/** Leaves out remarks such as "(formerly Blue Chip Fund)" and the plan and option at the end. */
export const fundName = (name: string) =>
  name
    .replace(/\([^)]*\b(formerly|erstwhile|segregated)\b[^)]*\)/gi, " ")
    .replace(/ - Regular\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

/** The name in a form that can be compared: AMFI's expense ratio file has no scheme codes. */
export const fundKey = (name: string) =>
  fundName(name)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(direct|regular|plan|growth|option|idcw|payout|reinvestment|dividend|bonus|retail|scheme|fund|the|cumulative)\b/g, " ")
    .replace(/[^a-z0-9]/g, "");

// ---------------------------------------------------------------------------
// Expense ratios
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const MAX_SHEET_BYTES = 200 * 1024 * 1024;

/** The rows of the first sheet of an .xlsx file whose texts are written in the cells, as AMFI's are. */
export function readXlsx(file: Buffer): Record<string, string>[] {
  const end = file.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0) throw new Error("AMFI did not send a spreadsheet");
  let at = file.readUInt32LE(end + 16);
  for (let i = file.readUInt16LE(end + 10); i > 0; i--) {
    const nameLength = file.readUInt16LE(at + 28);
    if (file.toString("utf8", at + 46, at + 46 + nameLength) === "xl/worksheets/sheet1.xml") {
      const local = file.readUInt32LE(at + 42);
      const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
      const data = file.subarray(start, start + file.readUInt32LE(at + 20));
      const xml = (file.readUInt16LE(at + 10) === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: MAX_SHEET_BYTES })).toString("utf8");
      return [...xml.matchAll(/<row .*?<\/row>/gs)].map(([row]) =>
        Object.fromEntries([...row.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(?:<v>(.*?)<\/v>)?<\/c>)/gs)].map(([, column, text = ""]) => [column, text.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e])])),
      );
    }
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  throw new Error("AMFI's spreadsheet has no first sheet");
}

export type Ter = { ter: number; date: string };

/** The newest total expense ratio of the Regular plan of each fund, by `fundKey`. */
export function parseTer(rows: Record<string, string>[]): Map<string, Ter> {
  const column = (title: string) => Object.entries(rows[0] ?? {}).find(([, t]) => t.trim().toLowerCase().startsWith(title))?.[0];
  const name = column("scheme name");
  const day = column("ter date");
  const total = column("regular plan - total ter");
  if (!name || !day || !total) throw new Error("AMFI changed the columns of its expense ratio file");
  const out = new Map<string, Ter>();
  for (const row of rows.slice(1)) {
    const ter = Number(row[total] || NaN);
    const serial = Number(row[day] || NaN); // days since 30 December 1899
    if (!(ter > 0 && ter < 10) || !Number.isFinite(serial)) continue;
    const date = new Date((serial - 25569) * 86_400_000).toISOString().slice(0, 10);
    const key = fundKey(row[name] ?? "");
    if (date >= (out.get(key)?.date ?? "")) out.set(key, { ter, date });
  }
  return out;
}

/** `today` is YYYY-MM-DD. Early in a month few funds have reported, so last month is used then. */
export async function expenseRatios(today: string): Promise<Map<string, Ter>> {
  const [year, month] = today.split("-").map(Number);
  for (const back of [0, 1]) {
    const m = new Date(Date.UTC(year, month - 1 - back, 1)).toISOString();
    const res = await download(`populate-te-rdata-revised?MF_ID=All&Month=${m.slice(5, 7)}-${m.slice(0, 4)}&strCat=-1&strType=-1&excel=true`);
    const ters = parseTer(readXlsx(Buffer.from(await res.arrayBuffer())));
    if (ters.size >= 1000) return ters;
  }
  throw new Error("AMFI's expense ratio file looked incomplete");
}

// ---------------------------------------------------------------------------
// Fund size
// ---------------------------------------------------------------------------

type AumGroup = { schemes: { SchemeNAVName: string; AMFI_Code: number; AverageAumForTheMonth: Record<string, number> }[] };

/** One plan and option. `siblings` are the plans of the same fund house in the same category. */
export type Plan = { name: string; crore: number; siblings: Plan[] };

/** Every plan by AMFI code. Its name says which plan it is, which the NAV file often leaves out. */
export function parseAum(groups: AumGroup[]): Map<string, Plan> {
  const out = new Map<string, Plan>();
  for (const { schemes } of groups) {
    const siblings: Plan[] = [];
    for (const s of schemes) {
      const lakh = Object.values(s.AverageAumForTheMonth).reduce((sum, v) => sum + (Number(v) || 0), 0);
      const plan = { name: s.SchemeNAVName, crore: lakh / 100, siblings };
      siblings.push(plan);
      out.set(String(s.AMFI_Code), plan);
    }
  }
  return out;
}

/** Size of the whole fund, all its plans together. `key` is the fund's present `fundKey`. */
export function fundSize(plan: Plan | undefined, key: string): number | null {
  if (!plan) return null;
  // The list is a quarter old, so a fund renamed since then is still under its old name.
  const listed = fundKey(plan.name);
  const stem = listed.startsWith(key) ? key : listed;
  return plan.siblings.filter((p) => fundKey(p.name).startsWith(stem)).reduce((sum, p) => sum + p.crore, 0);
}

/** Average size over the last quarter that AMFI has published. */
export async function averageAum(): Promise<{ period: string; plans: Map<string, Plan> }> {
  const address = "average-aum-schemewise?strType=Categorywise&MF_ID=0&fyId=";
  for (const year of [1, 2]) {
    const { data } = (await (await download(address + year)).json()) as { data?: { periods?: { id: number; period: string }[] } };
    for (const { id, period } of data?.periods ?? []) {
      const { data: groups } = (await (await download(`${address}${year}&periodId=${id}`)).json()) as { data?: AumGroup[] };
      const plans = parseAum(groups ?? []);
      if (plans.size >= 1000) return { period, plans };
    }
  }
  throw new Error("AMFI's fund sizes looked incomplete");
}
