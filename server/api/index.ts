// REST API for the mobile app, under /api/v1. The web app keeps using tRPC under /api/trpc.
import express, { Router } from "express";
import { authRouter } from "./auth";
import { loadConfig, type ApiConfig } from "./config";
import { openDb } from "./db";
import type { Deps } from "./deps";
import { fundsRouter, watchlistRouter } from "./funds";
import { goalsRouter } from "./goals";
import { errorHandler, noRoute } from "./http";
import { exchangeProfileRouter } from "./exchangeProfile";
import { investorsRouter } from "./investors";
import { kycRouter } from "./kyc";
import { investRouter, ordersRouter } from "./orders";
import { portfolioRouter } from "./portfolio";
import { createProviders } from "./providers";
import { reportsRouter } from "./reports";
import { riskProfileRouter } from "./riskProfile";
import { fundReviewRouter } from "./shelf";
import { sipsRouter } from "./sips";
import { assistantRouter, contentRouter, supportRouter } from "./support";
import { webhooksRouter } from "./webhooks";

export function createApiRouter(deps: Deps): Router {
  const r = Router();
  r.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    next();
  });
  r.use("/webhooks", webhooksRouter(deps)); // before the JSON parser: signatures cover the raw body
  r.use(express.json({ limit: "100kb" }));
  r.use("/auth", authRouter(deps));
  r.use("/mutual-funds", fundsRouter(deps));
  r.use("/investors/me/watchlist", watchlistRouter(deps));
  r.use("/investors/me/risk-profile", riskProfileRouter(deps));
  r.use("/investors/me/exchange-profile", exchangeProfileRouter(deps));
  r.use("/investors/me", investorsRouter(deps));
  r.use("/onboarding", kycRouter(deps));
  r.use("/goals", goalsRouter(deps));
  // For now any signed-in user may open this, so it must not exist outside development.
  if (deps.config.isLocal) r.use("/fund-review", fundReviewRouter(deps));
  r.use("/invest", investRouter(deps));
  r.use("/orders", ordersRouter(deps));
  r.use("/sips", sipsRouter(deps));
  r.use("/portfolio", portfolioRouter(deps));
  r.use("/reports", reportsRouter(deps));
  r.use("/content", contentRouter(deps));
  r.use("/assistant", assistantRouter(deps));
  r.use("/support", supportRouter(deps));
  r.use(noRoute);
  r.use(errorHandler);
  return r;
}

export async function createDeps(config: ApiConfig = loadConfig()): Promise<Deps> {
  const { db, prepare, check } = openDb(config.databaseUrl, { caFile: config.databaseCaFile });
  // Locally an empty database gets its tables by itself. Production only checks: surgamcapital-db creates and changes them.
  await (config.isLocal ? prepare() : check());
  return { config, db, providers: createProviders(config), now: () => new Date() };
}
