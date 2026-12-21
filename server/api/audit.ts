import type { Request } from "express";
import { immutableAuditLogs, type AUDIT_ENTITIES } from "../../drizzle/schema";
import { canonical, sha256 } from "./crypto";
import type { Conn } from "./db";

export type Actor = { userId: number; role: string };
export type RequestInfo = { ip?: string; userAgent?: string };
export const requestInfo = (req: Request): RequestInfo => ({ ip: req.ip?.slice(0, 45), userAgent: req.headers["user-agent"]?.slice(0, 255) });

/** Records who did what. `state` is hashed, not stored, so it may include private values. */
export async function audit(db: Conn, actor: Actor, action: string, entityName: (typeof AUDIT_ENTITIES)[number], entityId: number, state: unknown = null, info: RequestInfo = {}) {
  await db.insert(immutableAuditLogs).values({
    actorUserId: actor.userId,
    actorRole: actor.role,
    action,
    outcome: "SUCCESS",
    entityName,
    entityId,
    ipAddress: info.ip ?? null,
    userAgent: info.userAgent ?? null,
    stateHash: sha256(canonical({ actor: actor.userId, action, entityName, entityId, state })),
  });
}
