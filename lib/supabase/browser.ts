"use client";
import { createBrowserClient } from "@supabase/ssr";

/**
 * Browser client acting as the signed-in user (session cookie). Used only to upload resume files straight to
 * private storage at paths the server registered; every other read and write goes through server actions.
 */
export function createBrowserSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase is not configured.");
  if (key.startsWith("sb_secret_")) throw new Error("A secret key must never be used in the browser.");
  return createBrowserClient(url, key);
}
