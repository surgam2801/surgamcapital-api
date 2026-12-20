// The AWS Lambda entry points answer like the server does.
import { beforeAll, describe, expect, it } from "vitest";

type Lambda = typeof import("../../server/lambda");
let lambda: Lambda;

beforeAll(async () => {
  process.env.AWS_LAMBDA_FUNCTION_NAME = "surgam-api-test"; // so importing the app starts no server
  process.env.DATABASE_URL = "pglite:memory";
  lambda = await import("../../server/lambda");
});

const event = (method: string, path: string) =>
  ({
    version: "2.0",
    routeKey: "$default",
    rawPath: path,
    rawQueryString: "",
    headers: { host: "api.example.com" },
    requestContext: { http: { method, path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "vitest" }, requestId: "r1", stage: "$default", timeEpoch: 0 },
    isBase64Encoded: false,
  }) as never;
const context = { callbackWaitsForEmptyEventLoop: true } as never;

describe("lambda", () => {
  it("serves HTTP requests through the whole app", async () => {
    const health = (await lambda.http(event("GET", "/api/health"), context)) as { statusCode: number; body: string };
    expect(health.statusCode).toBe(200);
    expect(JSON.parse(health.body)).toMatchObject({ ok: true });
    const signedOut = (await lambda.http(event("GET", "/api/v1/investors/me/risk-profile"), context)) as { statusCode: number };
    expect(signedOut.statusCode).toBe(401);
  }, 60_000);

  it("runs migrations and named jobs, and refuses unknown ones", async () => {
    await expect(lambda.jobs({ job: "migrate" })).resolves.toEqual({ job: "migrate", ran: true });
    await expect(lambda.jobs({ job: "bse-ping" })).resolves.toEqual({ job: "bse-ping", ran: true });
    await expect(lambda.jobs({ job: "nope" })).rejects.toThrow(/Unknown job/);
  }, 60_000);
});
