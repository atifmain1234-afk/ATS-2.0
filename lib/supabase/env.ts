/**
 * Public Supabase settings. Both values are safe in the browser (the publishable key only grants what RLS allows).
 * The service-role / secret key is never read by this application.
 */
export interface SupabaseEnv { url: string; key: string }

export function supabaseEnv(): SupabaseEnv | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim());
  if (!url || !key) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") return null;
  } catch {
    return null;
  }
  // Defence in depth: refuse to run if a secret key was put in a public variable by mistake.
  if (/^sb_secret_/.test(key) || /service_role/.test(decodeJwtRole(key) ?? "")) {
    throw new Error("A Supabase SECRET/service-role key was configured as a public key. Use the publishable key.");
  }
  return { url, key };
}

function decodeJwtRole(key: string): string | null {
  const part = key.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")).role ?? null;
  } catch {
    return null;
  }
}

export const authConfigured = () => supabaseEnv() !== null;
