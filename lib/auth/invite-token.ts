import { createHash, randomBytes } from "node:crypto";

/** 256-bit single-use token. Only its SHA-256 is stored; the raw token is shown once to the inviter. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}

export const hashInviteToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

export const isWellFormedToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(t);
