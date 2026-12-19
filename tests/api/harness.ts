// Starts the mobile API on a free port with a clean database, fake providers and a fixed clock.
// Runs on PGlite (Postgres inside Node) by default. Set TEST_DATABASE_URL (a Postgres database whose
// name contains "test") to run on a real server.
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { createApiRouter } from "../../server/api";
import { loadConfig } from "../../server/api/config";
import { openDb } from "../../server/api/db";
import type { Deps } from "../../server/api/deps";
import { createProviders } from "../../server/api/providers";
import { mockProviders } from "../../server/api/providers/mock";

export type Reply = { status: number; body: any; headers: Headers };
export type Harness = {
  deps: Deps;
  sms: { mobile: string; text: string }[];
  setNow(iso: string): void;
  call(method: string, path: string, opts?: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: BodyInit }): Promise<Reply>;
  lastOtp(): string;
  close(): Promise<void>;
};

/**
 * A clean database for one harness, built from the migrations as a deployment would. On a real server
 * each harness gets a database of its own, named after TEST_DATABASE_URL's, so two harnesses open at
 * once (as in mockData.test.ts) never clear each other's rows. It is dropped again on close.
 */
async function prepareDatabase(url: string): Promise<{ url: string; drop: () => Promise<void> }> {
  if (url.startsWith("pglite:")) return { url, drop: async () => {} };
  const base = new URL(url);
  const name = base.pathname.slice(1);
  if (!/test/i.test(name) || !/^\w+$/.test(name)) throw new Error("TEST_DATABASE_URL must name a database containing 'test': its tables are dropped");
  const own = `${name}_${crypto.randomBytes(4).toString("hex")}`;
  const admin = async (statement: string) => {
    const { db, close } = openDb(url);
    try {
      await db.execute(sql.raw(statement));
    } finally {
      await close();
    }
  };
  await admin(`create database "${own}"`);
  const target = new URL(url);
  target.pathname = `/${own}`;
  return { url: target.toString(), drop: () => admin(`drop database if exists "${own}" with (force)`) };
}

export async function startApi(now = "2026-12-12T06:00:00Z"): Promise<Harness> {
  const prepared = await prepareDatabase(process.env.TEST_DATABASE_URL ?? "pglite:memory");
  const url = prepared.url;
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: url,
    API_MASTER_SECRET: crypto.randomBytes(32).toString("base64"),
    FILE_STORE_DIR: path.join(os.tmpdir(), `surgam-test-${crypto.randomUUID()}`),
    PUBLIC_BASE_URL: "http://localhost:3000",
    WEBHOOK_SECRET_ACME: "acme-secret",
  } as NodeJS.ProcessEnv);
  const { db, migrate, close } = openDb(config.databaseUrl);
  await migrate();
  let clock = new Date(now);
  const sms: Harness["sms"] = [];
  const deps: Deps = { config, db, now: () => clock, providers: { ...createProviders(config), ...mockProviders({ now: () => clock }) } };
  deps.providers.sms = {
    async send(mobile, text) {
      sms.push({ mobile, text });
    },
  };
  const app = express();
  app.use("/api/v1", createApiRouter(deps));
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  return {
    deps,
    sms,
    setNow(iso) {
      clock = new Date(iso);
    },
    lastOtp: () => /^(\d{6})/.exec(sms.at(-1)?.text ?? "")?.[1] ?? "",
    async call(method, p, opts = {}) {
      const headers: Record<string, string> = { ...opts.headers };
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
      if (opts.body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetch(base + p, { method, headers, body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) });
      const text = await res.text();
      let body: unknown = text;
      if (res.headers.get("content-type")?.includes("json")) body = JSON.parse(text);
      return { status: res.status, body, headers: res.headers };
    },
    async close() {
      await new Promise<void>((r) => server.close(() => r()));
      await close();
      await prepared.drop();
    },
  };
}

let count = 0;
export const newMobile = () => `+9198765${String(10_000 + count++)}`;
export const PASSWORD = "correct horse battery";

export async function signUp(h: Harness, name = `user${count}`, mobile = newMobile()) {
  const reg = await h.call("POST", "/auth/register", { body: { username: name, password: PASSWORD, email: `${name}@example.com`, mobileNumber: mobile } });
  const ok = await h.call("POST", "/auth/otp/verify", { body: { challengeId: reg.body.data.challengeId, otp: h.lastOtp() } });
  return { name, mobile, token: ok.body.data.accessToken as string, refreshToken: ok.body.data.refreshToken as string };
}

const letters = "ABCDEFGHIJ";
/** A different, valid-looking PAN each time. */
export const newPan = () => {
  const n = String(1000 + count++);
  return `ZZ${[...n.slice(1)].map((d) => letters[Number(d)]).join("")}${n}K`;
};

export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

export async function uploadSelfie(h: Harness, token: string, id: string, bytes: Uint8Array = JPEG) {
  const form = new FormData();
  form.append("photo", new Blob([bytes as BlobPart]), "selfie.jpg");
  return h.call("POST", `/onboarding/${id}/kyc/selfie`, { token, raw: form });
}

/** Signed up, KYC done, with a verified bank account and an active mandate. */
export async function investor(h: Harness) {
  const u = await signUp(h);
  const { token } = u;
  const id = (await h.call("POST", "/onboarding", { token })).body.data.applicationId;
  await h.call("POST", `/onboarding/${id}/kyc/start`, { token, body: { pan: newPan(), aadhaarNumber: "234567890123", consent: true } });
  await h.call("POST", `/onboarding/${id}/kyc/verify-otp`, { token, body: { otp: "123456" } });
  await uploadSelfie(h, token, id);
  await h.call("POST", `/onboarding/${id}/kyc/submit`, { token });
  const before = h.deps.now();
  h.setNow(new Date(before.getTime() + 60_000).toISOString());
  const done = await h.call("POST", "/onboarding", { token });
  if (done.body.data.status !== "COMPLETED") throw new Error(`KYC did not finish: ${JSON.stringify(done.body)}`);
  const bank = (await h.call("POST", "/investors/me/bank-accounts", { token, body: { accountNumber: `5010${String(1e8 + count++)}`, ifsc: "HDFC0001234" } })).body.data;
  const mandate = (await h.call("POST", "/investors/me/mandates", { token, body: { bankAccountId: bank.id, type: "UPI_AUTOPAY", maxAmount: 25000 } })).body.data;
  return { ...u, bank, mandate };
}

export type Investor = Awaited<ReturnType<typeof investor>>;

/** Asks for a code for exactly this order, then confirms it. */
export async function place(h: Harness, token: string, body: Record<string, unknown>, where = "/orders", headers: Record<string, string> = {}) {
  const c = await h.call("POST", "/orders/otp", { token, body });
  if (c.status !== 200) return c;
  return h.call("POST", where, { token, headers, body: { ...body, challengeId: c.body.data.challengeId, otp: h.lastOtp() } });
}
