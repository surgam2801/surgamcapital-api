// Entry points for AWS Lambda (see infra/template.yaml). The same code as the server, without a port:
//   http   behind API Gateway: the whole app, /api/v1 (mobile and web REST) and /api/trpc.
//   jobs   on an EventBridge schedule, { "job": "main" | "returns" | "fund-scores" | "bse-ping" },
//          or invoked by hand with { "job": "migrate" } once per deploy, before new code takes traffic.
// One app and one database pool per warm Lambda container: built on the first event, then reused.
import "dotenv/config";
import type { APIGatewayProxyEventV2, Context } from "aws-lambda";
import serverless from "serverless-http";
import { createApp } from "./_core/index";
import { openDb } from "./api/db";
import { createDeps } from "./api";
import type { Deps } from "./api/deps";
import { JOBS, runLocked, type JobName } from "./api/jobs";

let httpHandler: Promise<ReturnType<typeof serverless>> | null = null;

export async function http(event: APIGatewayProxyEventV2, context: Context) {
  // Answer as soon as the reply is ready; the open pool must not keep the invocation running.
  context.callbackWaitsForEmptyEventLoop = false;
  httpHandler ??= createApp().then(({ app }) => serverless(app));
  return (await httpHandler)(event, context);
}

let deps: Promise<Deps> | null = null;

export type JobEvent = { job?: string };

export async function jobs(event: JobEvent, context?: Context): Promise<{ job: string; ran: boolean }> {
  if (context) context.callbackWaitsForEmptyEventLoop = false;
  const job = event?.job ?? "";
  if (job === "migrate") {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const { migrate, close } = openDb(url, { caFile: process.env.DATABASE_CA_FILE || null });
    try {
      await migrate();
    } finally {
      await close();
    }
    return { job, ran: true };
  }
  if (!(job in JOBS)) throw new Error(`Unknown job "${job}". Use one of: migrate, ${Object.keys(JOBS).join(", ")}.`);
  const { lockMs, run } = JOBS[job as JobName];
  deps ??= createDeps();
  const d = await deps;
  return { job, ran: await runLocked(d, job, () => run(d).then(() => undefined), lockMs, true) };
}
