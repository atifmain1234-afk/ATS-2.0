import "server-only";
import { createHmac, randomUUID } from "node:crypto";

/**
 * Server-side signing of computed results. The key is shared only by this server (EVALUATION_SIGNING_KEY)
 * and the database (private.app_secrets); staff cannot forge or alter a signed result through the API.
 */
export class SigningNotConfigured extends Error {
  constructor() {
    super("Evaluation recording is not configured on this deployment (EVALUATION_SIGNING_KEY). An administrator must add it; see docs/PROJECT_STATE.md.");
    this.name = "SigningNotConfigured";
  }
}

export function signingKey(): string {
  const k = process.env.EVALUATION_SIGNING_KEY?.trim();
  if (!k || k.length < 32) throw new SigningNotConfigured();
  return k;
}

export function signPayload(kind: "evaluation" | "verification" | "ai_insight", actor: string, body: Record<string, unknown>): { p_payload: string; p_signature: string } {
  const payload = JSON.stringify({ v: 1, kind, actor, issued_at: Date.now(), nonce: randomUUID(), ...body });
  return { p_payload: payload, p_signature: createHmac("sha256", signingKey()).update(payload, "utf8").digest("hex") };
}
