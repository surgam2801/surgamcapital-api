// Articles and pages, Sakhi's fixed answers, callbacks, advisor chat.
import { and, asc, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { callbackRequests, contentItems, supportConversations, supportMessages, users } from "../../drizzle/schema";
import { me, normaliseMobile, optionalAuth, requireAuth } from "./auth";
import { ARTICLES, FALLBACK, KYC_LINES, PAGES, TOPICS, type Article, type Page, type Topic } from "./contentText";
import { reference } from "./crypto";
import { insertId } from "./db";
import type { Deps } from "./deps";
import { handle, invalid, notFound, parse } from "./http";
import { advisorFor, kycStatus } from "./investors";
import { limit } from "./rateLimit";

type ItemType = "ARTICLE" | "PAGE" | "ASSISTANT_TOPIC";
const lang = z.enum(["en", "hi", "mr"]).catch("en");
const langQuery = z.object({ lang: lang.default("en") });

type Published = typeof contentItems.$inferSelect;

/** The newest published version of each item, in the asked language or else English. */
async function published(deps: Deps, itemType: ItemType, language: "en" | "hi" | "mr", slug?: string): Promise<Map<string, Published>> {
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
  return { slug: row.slug, title: row.title, summary: row.summary ?? "", iconKey: row.iconKey ?? "article", sections: (row.bodyJson as { sections: Article["sections"] }).sections };
}

async function articles(deps: Deps, language: "en" | "hi" | "mr", slug?: string): Promise<Article[]> {
  const rows = await published(deps, "ARTICLE", language, slug);
  const builtIn = ARTICLES.filter((a) => !slug || a.slug === slug);
  const merged = builtIn.map((a) => (rows.has(a.slug) ? toArticle(rows.get(a.slug)!) : a));
  return [...merged, ...[...rows.values()].filter((r) => !ARTICLES.some((a) => a.slug === r.slug)).map(toArticle)];
}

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
    if (row) return { slug, title: row.title, body: (row.bodyJson as { body: string }).body, version: row.version, publishedAt: row.publishedAt!.toISOString() };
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

async function reply(deps: Deps, req: Request) {
  await limit(deps, "assistantByIp", req.ip ?? "unknown");
  const b = parse(z.object({ text: z.string().trim().min(1, "Type a question first.").max(1000, "Please ask a shorter question."), language: lang.default("en") }), req.body);
  const rows = await published(deps, "ASSISTANT_TOPIC", b.language);
  const override = (t: Topic): Topic => {
    const body = rows.get(t.slug)?.bodyJson as Partial<Topic> | undefined;
    // English keywords keep working next to translated ones.
    return body ? { ...t, ...body, slug: t.slug, keywords: [...t.keywords, ...(body.keywords ?? [])] } : t;
  };
  const extra = [...rows.values()].filter((r) => r.slug !== FALLBACK.slug && !TOPICS.some((t) => t.slug === r.slug)).map((r) => ({ keywords: [], text: "", ...(r.bodyJson as Partial<Topic>), slug: r.slug }));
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
  await deps.db.insert(callbackRequests).values({ reference: ref, userId: req.identity?.userId ?? null, mobile, topic: b.topic, slot: b.slot });
  return { reference: ref };
}

async function conversation(deps: Deps, req: Request) {
  const id = me(req);
  const mine = eq(supportConversations.userId, id.userId);
  const advisor = await advisorFor(deps, id.investorId);
  await deps.db.insert(supportConversations).values({ userId: id.userId, partnerId: advisor.partnerId }).onConflictDoNothing();
  const [row] = await deps.db.select().from(supportConversations).where(mine);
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
  const [row] = await deps.db.select().from(supportConversations).where(eq(supportConversations.userId, me(req).userId));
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
