import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";

/** An expected failure. `message` is shown to the investor, so write it in plain language. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new ApiError(404, "NOT_FOUND", `${what} was not found.`);
export const invalid = (message: string) => new ApiError(400, "VALIDATION_ERROR", message);

export const envelope = (data: unknown, message = "OK") => ({ success: true, message, data, timestamp: new Date().toISOString() });

/** Wraps a handler: its return value becomes `data`, a thrown error goes to the error handler. */
export function handle(fn: (req: Request, res: Response) => Promise<unknown>, status = 200): RequestHandler {
  return (req, res, next) => {
    fn(req, res)
      .then((data) => {
        if (!res.headersSent) res.status(status).json(envelope(data));
      })
      .catch(next);
  };
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  // Messages written in the schemas are complete sentences; zod's own need the field name.
  const custom = /[.]$/.test(issue.message);
  throw invalid(custom ? issue.message : `${issue.path.join(".") || "Request"}: ${issue.message}`);
}

const failure = (code: string, message: string) => ({ success: false, error: { code, message }, timestamp: new Date().toISOString() });

export const noRoute: RequestHandler = (_req, res) => {
  res.status(404).json(failure("NOT_FOUND", "This address does not exist."));
};

// Express recognises an error handler by its four arguments.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    res.status(err.status).json(failure(err.code, err.message));
    return;
  }
  const http = err as { status?: number; type?: string; code?: string; name?: string };
  if (http.type === "entity.parse.failed") {
    res.status(400).json(failure("VALIDATION_ERROR", "The request is not valid JSON."));
    return;
  }
  if (http.type === "entity.too.large" || http.code === "LIMIT_FILE_SIZE") {
    res.status(413).json(failure("TOO_LARGE", "That file or request is too large."));
    return;
  }
  if (http.name === "MulterError" || http.status === 400) {
    res.status(400).json(failure("VALIDATION_ERROR", "The request could not be read."));
    return;
  }
  // Database errors carry the query and its values, so log only what identifies the fault.
  const cause = (err as { cause?: Error }).cause;
  const text = cause ? `${cause.name}: ${cause.message}` : `${(err as Error).name}: ${(err as Error).message}`;
  const where = ((err as Error).stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 4).join("\n");
  console.error(`[api/v1] ${req.method} ${req.baseUrl}${req.route?.path ?? ""} failed: ${text.slice(0, 300)}\n${where}`);
  res.status(500).json(failure("INTERNAL_ERROR", "Something went wrong on our side. Please try again."));
}

export const pageQuery = z.object({
  page: z.coerce.number().int().min(0).default(0),
  size: z.coerce.number().int().min(1).max(100).default(20),
});

export function pageOf<T>(items: T[], page: number, size: number, totalElements: number) {
  return { items, page, size, totalElements, totalPages: Math.ceil(totalElements / size) };
}

/** Numeric path id. Anything else cannot exist, so it is a 404. */
export function idParam(req: Request, what: string, name = "id"): number {
  const raw = String(req.params[name]);
  if (!/^\d{1,9}$/.test(raw)) throw notFound(what);
  return Number(raw);
}
