import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { afterExchange, decideConfirm, linkErrorPath } from "@/lib/auth/confirm";

/** Email links land here. See lib/auth/confirm.ts for why token_hash links go to a confirmation page first. */
export async function GET(request: NextRequest) {
  const d = decideConfirm(request.nextUrl.searchParams);
  const to = (path: string) => {
    const url = request.nextUrl.clone();
    const [p, q] = path.split("?");
    url.pathname = p;
    url.search = q ? `?${q}` : "";
    const res = NextResponse.redirect(url);
    res.headers.set("Referrer-Policy", "no-referrer");
    res.headers.set("Cache-Control", "no-store");
    return res;
  };

  if (d.kind === "interstitial") {
    const q = new URLSearchParams({ token_hash: d.tokenHash, type: d.type, next: d.next });
    return to(`/auth/verify?${q.toString()}`);
  }
  if (d.kind === "link_error") return to(linkErrorPath(d.flow));

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(d.code);
  if (error) console.error("[auth/confirm] code exchange failed (usually another device):", error.message);
  return to(afterExchange(!error, d));
}
