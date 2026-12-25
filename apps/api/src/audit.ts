import {
  type AuditActor,
  type LibraryRow,
  type NewAuditEntry,
  type QueryExecutor,
  recordAudit,
} from "@open-vod/core";
import type { Context } from "hono";
import { clientIp } from "./client-ip.js";
import type { ApiHonoEnv, ApiServices } from "./services.js";

/** Keeps the settings that really changed, as they were and as they are now. */
export function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  return Object.fromEntries(
    Object.keys(after)
      .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
      .map((key) => [key, { from: before[key], to: after[key] }]),
  );
}

/** Records what the caller of a request did, with their name and address. */
export function auditRequest(
  { trustedProxies }: Pick<ApiServices, "trustedProxies">,
  c: Context<ApiHonoEnv>,
  db: QueryExecutor,
  entry: Omit<NewAuditEntry, "actor" | "library" | "ipAddress"> & {
    /** Left out, it is whoever the session or the API key belongs to. */
    actor?: AuditActor;
    library?: LibraryRow;
  },
): Promise<void> {
  const principal = c.get("principal");
  let actor: AuditActor = { type: "unknown", id: null, name: "Unknown" };
  if (principal?.type === "user") {
    actor = { type: "user", id: principal.userId, name: principal.email };
  } else if (principal?.type === "api_key") {
    actor = { type: "api_key", id: principal.apiKeyId, name: principal.name };
  }
  return recordAudit(db, {
    ...entry,
    actor: entry.actor ?? actor,
    library: entry.library && { id: entry.library.id, name: entry.library.name },
    ipAddress: clientIp(c, trustedProxies),
  });
}
