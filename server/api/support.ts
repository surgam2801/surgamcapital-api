// Articles and pages, Sakhi's fixed answers, callbacks, advisor chat.
import { and, asc, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { assistantTopics, callbackRequests, contentItems, investorProfiles, supportConversations, supportMessages, users } from "../../drizzle/schema";
import { me, normaliseMobile, optionalAuth, requireAuth } from "./auth";
import { ARTICLES, FALLBACK, KYC_LINES, PAGES, TOPICS, type Article, type Page, type Topic } from "./contentText";
import { reference } from "./crypto";
import { addDays, istDate, istMidnight } from "./dates";
import { insertId, type Conn } from "./db";
import type { Deps } from "./deps";
import { handle, invalid, notFound, parse } from "./http";
import { advisorFor, kycStatus } from "./investors";
import { limit } from "./rateLimit";

type ItemType = "ARTICLE" | "PAGE";
type Language = "en" | "hi" | "mr";
type Section = Article["sections"][number];
const lang = z.enum(["en", "hi", "mr"]).catch("en");
const langQuery = z.object({ lang: lang.default("en") });

type Published = typeof contentItems.$inferSelect;

/** The newest published version of each item, in the asked language or else English. */
async function published(deps: Deps, itemType: ItemType, language: Language, slug?: string): Promise<Map<string, Published>> {
  const rows = await deps.db
    .select()
    .from(contentItems)
    .where(and(eq(contentItems.itemType, itemType), isNotNull(contentItems.publishedAt), inArray(contentItems.language, [language, "en"]), slug ? eq(contentItems.slug, slug) : undefined))
    .orderBy(desc(contentItems.version));
  const out = new Map<string, Published>();
  for (const row of rows) {
    const best = out.get(row.slug);
    if (!best || (best.language !== language && row.language === language)) out.set(row.slug, row);
  }
  return out;
}

function toArticle(row: Published): Article {
  return { slug: row.slug, title: row.title, summary: row.summary ?? "", iconKey: row.iconKey ?? "article", sections: row.bodyJson as Section[] };
}

async function articles(deps: Deps, language: Language, slug?: string): Promise<Article[]> {
  const rows = await published(deps, "ARTICLE", language, slug);
  const builtIn = ARTICLES.filter((a) => !slug || a.slug === slug);
  const merged = builtIn.map((a) => (rows.has(a.slug) ? toArticle(rows.get(a.slug)!) : a));
  return [...merged, ...[...rows.values()].filter((r) => !ARTICLES.some((a) => a.slug === r.slug)).map(toArticle)];
}

/** The app shows a page as one text. A heading that only repeats the title is left out. */
const pageText = (title: string, sections: Section[]) => sections.map((s) => (s.heading && s.heading !== title ? `${s.heading}\n${s.body}` : s.body)).join("\n\n");

export function contentRouter(deps: Deps): Router {
  const r = Router();
  r.get("/articles", handle(async (req) => (await articles(deps, parse(langQuery, req.query).lang)).map(({ slug, title, summary, iconKey }) => ({ slug, title, summary, iconKey }))));
  r.get("/articles/:slug", handle(async (req) => {
    const [a] = await articles(deps, parse(langQuery, req.query).lang, String(req.params.slug));
    if (!a) throw notFound("That article");
    return a;
  }));
  r.get("/pages/:slug", handle(async (req) => {
    const slug = String(req.params.slug);
    const row = (await published(deps, "PAGE", parse(langQuery, req.query).lang, slug)).get(slug);
    if (row) return { slug, title: row.title, body: pageText(row.title, row.bodyJson as Section[]), version: row.version, publishedAt: row.publishedAt!.toISOString() };
    const page: Page | undefined = PAGES.find((p) => p.slug === slug);
    if (!page) throw notFound("That page");
    return { ...page, version: 0, publishedAt: null };
  }));
  return r;
}

// ---------------------------------------------------------------------------
// Sakhi
// ---------------------------------------------------------------------------

/** Matches at the start of a word, so "hi" does not match "which". Works for Hindi and Marathi too. */
export function matchTopic(question: string, topics: Topic[]): Topic | null {
  const q = question.toLowerCase();
  const starts = (word: string) => {
    for (let at = q.indexOf(word); at >= 0; at = q.indexOf(word, at + 1)) if (at === 0 || !/[\p{L}\p{M}\p{N}_]/u.test(q[at - 1])) return true;
    return false;
  };
  return topics.find((t) => t.keywords.some((k) => starts(k.toLowerCase()))) ?? null;
}

/** The database writes a topic as SIP_BASICS, the built-in ones as sip-basics. */
const slugOf = (code: string) => code.toLowerCase().replace(/_/g, "-");

async function reply(deps: Deps, req: Request) {
  await limit(deps, "assistantByIp", req.ip ?? "unknown");
  const b = parse(z.object({ text: z.string().trim().min(1, "Type a question first.").max(1000, "Please ask a shorter question."), language: lang.default("en") }), req.body);
  const rows = await deps.db.select().from(assistantTopics).where(inArray(assistantTopics.language, [b.language, "en"]));
  const saved = new Map<string, Partial<Topic>>();
  // The asked language goes last, so it wins over English.
  for (const r of rows.sort((x, y) => Number(x.language === b.language) - Number(y.language === b.language) || x.id - y.id)) saved.set(slugOf(r.code), { keywords: r.keywords, text: r.answer, offerTeam: r.offerTeam, actions: r.actions });
  // English keywords keep working next to translated ones.
  const override = (t: Topic): Topic => ({ ...t, ...saved.get(t.slug), slug: t.slug, keywords: [...t.keywords, ...(saved.get(t.slug)?.keywords ?? [])] });
  const extra = [...saved].filter(([slug]) => slug !== FALLBACK.slug && !TOPICS.some((t) => t.slug === slug)).map(([slug, t]) => ({ keywords: [], text: "", ...t, slug }));
  const topic = matchTopic(b.text, [...TOPICS.map(override), ...extra]) ?? override(FALLBACK);
  const status = req.identity ? await kycStatus(deps.db, req.identity.userId) : "SIGNED_OUT";
  return { text: topic.text.replace("{kycStatus}", KYC_LINES[status]), offerTeam: topic.offerTeam ?? false, actions: topic.actions ?? [] };
}

export function assistantRouter(deps: Deps): Router {
  const r = Router();
  r.post("/messages", optionalAuth(deps), handle((req) => reply(deps, req)));
  return r;
}

// ---------------------------------------------------------------------------
// Callbacks and advisor chat
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;

/** When a slot such as "tomorrow, 10 AM–12 PM" begins and ends, in Indian time. Any other wording means within a day. */
export function slotTimes(slot: string, now: Date): { slotStart: Date; slotEnd: Date } {
  const m = /^(today|tomorrow),?\s*(\d{1,2})\s*(AM|PM)?\s*[–-]\s*(\d{1,2})\s*(AM|PM)$/i.exec(slot.trim());
  if (m) {
    const hour = (h: string, half: string) => (Number(h) % 12) + (half.toUpperCase() === "PM" ? 12 : 0);
    const day = istMidnight(addDays(istDate(now), m[1].toLowerCase() === "tomorrow" ? 1 : 0)).getTime();
    const [from, to] = [hour(m[2], m[3] ?? m[5]), hour(m[4], m[5])];
    if (to > from) return { slotStart: new Date(day + from * HOUR_MS), slotEnd: new Date(day + to * HOUR_MS) };
  }
  return { slotStart: now, slotEnd: new Date(now.getTime() + 24 * HOUR_MS) };
}

async function requestCallback(deps: Deps, req: Request) {
  await limit(deps, "callbackByIp", req.ip ?? "unknown");
  const b = parse(z.object({ topic: z.string().trim().min(1, "Choose a topic.").max(120), slot: z.string().trim().min(1, "Choose a time.").max(120), mobile: z.string().max(20).nullish() }), req.body);
  let mobile: string | null = null;
  if (req.identity) {
    const [u] = await deps.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, req.identity.userId));
    mobile = u.mobile;
  }
  if (b.mobile) {
    mobile = normaliseMobile(b.mobile);
    if (!mobile) throw invalid("Enter a valid Indian mobile number.");
  }
  if (!mobile) throw invalid("Enter the mobile number we should call.");
  const ref = reference("SC-CB", 6);
  await deps.db.insert(callbackRequests).values({ reference: ref, userId: req.identity?.userId ?? null, mobile, topic: b.topic, slot: b.slot, ...slotTimes(b.slot, deps.now()) });
  return { reference: ref };
}

/** The investor's newest conversation, if any. */
async function latestConversation(db: Conn, userId: number) {
  const [row] = await db.select().from(supportConversations).where(eq(supportConversations.userId, userId)).orderBy(desc(supportConversations.id)).limit(1);
  return row ?? null;
}

async function conversation(deps: Deps, req: Request) {
  const id = me(req);
  const advisor = await advisorFor(deps, id.investorId);
  const row = await deps.db.transaction(async (tx) => {
    // One at a time per investor, so two first messages do not open two conversations.
    await tx.select({ id: investorProfiles.id }).from(investorProfiles).where(eq(investorProfiles.id, id.investorId)).for("update");
    const there = await latestConversation(tx, id.userId);
    if (there) return there;
    const [made] = await tx.insert(supportConversations).values({ userId: id.userId, partnerId: advisor.partnerId }).returning();
    return made;
  });
  return { row, advisor };
}

async function sendMessage(deps: Deps, req: Request) {
  await limit(deps, "chatByUser", String(me(req).userId));
  const { message } = parse(z.object({ message: z.string().trim().min(1, "Type a message first.").max(2000, "Please keep the message under 2,000 characters.") }), req.body);
  const { row, advisor } = await conversation(deps, req);
  const messageId = insertId(await deps.db.insert(supportMessages).values({ conversationId: row.id, senderType: "INVESTOR", senderUserId: me(req).userId, body: message }).returning({ id: supportMessages.id }));
  await deps.db.update(supportConversations).set({ status: "OPEN", partnerId: advisor.partnerId, lastMessageAt: deps.now() }).where(eq(supportConversations.id, row.id));
  return { advisorName: advisor.name, conversationId: String(row.id), messageId: String(messageId) };
}

async function readMessages(deps: Deps, req: Request) {
  const q = parse(z.object({ conversationId: z.string().max(12).optional(), after: z.coerce.number().int().min(0).default(0) }), req.query);
  const row = await latestConversation(deps.db, me(req).userId);
  if (q.conversationId && String(row?.id) !== q.conversationId) throw notFound("That conversation");
  if (!row) return { conversationId: null, messages: [] };
  const rows = await deps.db
    .select()
    .from(supportMessages)
    .where(and(eq(supportMessages.conversationId, row.id), gt(supportMessages.id, q.after)))
    .orderBy(asc(supportMessages.id))
    .limit(200);
  return { conversationId: String(row.id), messages: rows.map((m) => ({ id: String(m.id), sender: m.senderType, text: m.body, sentAt: m.createdAt.toISOString() })) };
}

export function supportRouter(deps: Deps): Router {
  const r = Router();
  r.post("/callbacks", optionalAuth(deps), handle((req) => requestCallback(deps, req), 201));
  r.post("/advisor-chat", requireAuth(deps), handle((req) => sendMessage(deps, req)));
  r.get("/advisor-chat/messages", requireAuth(deps), handle((req) => readMessages(deps, req)));
  return r;
}
