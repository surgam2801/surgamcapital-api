// Calls the REST API the way the app does, on a private port.
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApiRouter } from "../api";
import { istDate } from "../api/dates";
import type { Deps } from "../api/deps";
import type { Scheme } from "../../shared/mf/types";
import { MOCK_OTP } from "./database";
import type { Slot } from "./market";

export const MOCK_PASSWORD = "Surgam@Mock123";

/** Returns the `data` part of the reply. Any error stops the seeding. */
export type Call = (method: string, path: string, body?: unknown) => Promise<any>;
export type Line = [slot: Slot, amount: number];

export async function openApi(deps: Deps, funds: Partial<Record<Slot, Scheme>>) {
  const app = express();
  app.use("/api/v1", createApiRouter(deps));
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  // Between two calls the jobs can keep this process busy for longer than the usual 5 seconds. A connection
  // closed for being idle in that time makes the next call fail.
  server.keepAliveTimeout = 600_000;
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const otp = MOCK_OTP;

  const client = (token?: string): Call => async (method, path, body) => {
    const headers: Record<string, string> = { "User-Agent": "surgam-mock-data" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const form = body instanceof FormData;
    if (body !== undefined && !form) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: form ? body : body === undefined ? undefined : JSON.stringify(body) });
    const json = (await res.json()) as { data?: unknown; error?: { code: string; message: string } };
    if (!res.ok) throw new Error(`${method} ${path} on ${istDate(deps.now())} gave ${res.status} ${json.error?.code}: ${json.error?.message}`);
    return json.data;
  };
  const verify = async (c: { challengeId: string }) => client((await client()("POST", "/auth/otp/verify", { challengeId: c.challengeId, otp })).accessToken);

  const confirm = async (call: Call, path: string, order: Record<string, unknown>) => {
    const { challengeId } = await call("POST", "/orders/otp", order);
    return call("POST", path, { ...order, challengeId, otp });
  };

  return {
    signIn: async (username: string) => verify(await client()("POST", "/auth/login", { username, password: MOCK_PASSWORD })),

    register: async (username: string, mobileNumber: string) =>
      verify(await client()("POST", "/auth/register", { username, password: MOCK_PASSWORD, email: `${username}@example.com`, mobileNumber })),

    async doKyc(call: Call, pan: string, aadhaarNumber: string) {
      const path = `/onboarding/${(await call("POST", "/onboarding")).applicationId}/kyc`;
      await call("POST", `${path}/start`, { pan, aadhaarNumber, consent: true });
      await call("POST", `${path}/verify-otp`, { otp: MOCK_OTP });
      const form = new FormData();
      form.append("photo", new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])]), "selfie.jpg");
      await call("POST", `${path}/selfie`, form);
      await call("POST", `${path}/submit`);
    },

    /** Uses the first payment option. With a short fund list some slots are empty and are left out. */
    async buy(call: Call, mode: "SIP" | "LUMPSUM", wanted: Line[], more: Record<string, unknown> = {}) {
      const lines = wanted.filter(([slot]) => funds[slot]).map(([slot, amount]) => ({ schemeId: funds[slot]!.code, amount }));
      if (!lines.length) return;
      const s = await call("GET", "/invest/setup");
      const paymentMethodId = (mode === "SIP" ? s.sipMandateOptions : s.paymentMethodOptions)[0].id;
      await confirm(call, "/orders", { mode, lines, paymentMethodId, ...more });
    },

    async redeem(call: Call, slot: Slot, amount: number) {
      const self = (await call("GET", "/investors/me")).familyMembers.find((m: any) => m.self).memberId;
      const held = (await call("GET", `/portfolio/holdings?memberId=${self}`)).items.find((h: any) => h.schemeId === funds[slot]?.code);
      if (held) await confirm(call, "/orders/redemptions", { holdingId: held.id, amount });
    },

    /** The running or paused SIP in this fund. */
    async sipOf(call: Call, slot: Slot) {
      return (await call("GET", "/sips")).items.find((p: any) => p.schemeId === funds[slot]?.code && p.status !== "STOPPED");
    },

    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
