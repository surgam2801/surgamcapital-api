import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware } from "./cors";
import { clearLegacySessionCookie } from "./cookies";
import { ensureLoaded } from "../mf/amfi";
import { createApiRouter, createDeps } from "../api";
import { startJobs } from "../api/jobs";
import type { Deps } from "../api/deps";

/** The whole HTTP app: the REST API for the apps under /api/v1 and tRPC for the web app. */
export async function createApp() {
  const app = express();

  app.use(createCorsMiddleware());
  app.use(clearLegacySessionCookie());

  // Before the 50 MB parsers below: this API sets its own, smaller limits.
  const mobile = await openMobileApi();
  if (mobile) {
    app.set("trust proxy", mobile.config.trustProxy);
    app.use("/api/v1", createApiRouter(mobile));
  } else {
    app.use("/api/v1", (_req, res) => {
      res.status(503).json({ success: false, error: { code: "NOT_CONFIGURED", message: "The service is not available right now." }, timestamp: new Date().toISOString() });
    });
  }

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  registerStorageProxy(app);
  registerOAuthRoutes(app);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );
  return { app, mobile };
}

/** The mobile API needs settings the web app does not. Without them it stays off and says why. */
async function openMobileApi(): Promise<Deps | null> {
  try {
    return await createDeps();
  } catch (err) {
    console.error(`[api/v1] switched off: ${(err as Error).message}`);
    return null;
  }
}

async function startServer() {
  const { app, mobile } = await createApp();
  const server = createServer(app);
  const port = parseInt(process.env.PORT || "3000");
  server.listen(port, () => {
    console.log(`[api] server listening on ${port}`);
    // Warm the mutual fund scheme master so the first page load is fast.
    void ensureLoaded();
    if (mobile?.config.jobsEnabled) startJobs(mobile);
  });
}

// On AWS Lambda the handler in server/lambda.ts builds the app instead, and nothing listens on a port.
if (!process.env.AWS_LAMBDA_FUNCTION_NAME) {
  startServer().catch((err: Error) => {
    console.error(`[api] server failed to start: ${err.message}`);
  });
}
