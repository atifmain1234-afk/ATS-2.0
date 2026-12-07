import { NextResponse } from "next/server";
import { authorize, AuthzError, UUID_RE } from "@/lib/auth/session";
import { RESUME_BUCKET } from "@/lib/recruitment/service";

export const dynamic = "force-dynamic";

/**
 * Opens a private resume: checks membership on the server, then redirects to a signed URL valid for 60 s.
 * The storage policy checks membership again when the URL is signed.
 */
export async function GET(_: Request, { params }: { params: Promise<{ orgId: string; docId: string }> }) {
  const { orgId, docId } = await params;
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (!UUID_RE.test(orgId) || !UUID_RE.test(docId)) return new NextResponse("Not found", { status: 404, headers });
  try {
    const { supabase } = await authorize(orgId, "org.view");
    const { data: doc, error } = await supabase.from("candidate_documents").select("storage_path, status").eq("id", docId).eq("organization_id", orgId).maybeSingle();
    if (error) throw error;
    if (!doc || doc.status === "awaiting_upload") return new NextResponse("Not found", { status: 404, headers });
    const signed = await supabase.storage.from(RESUME_BUCKET).createSignedUrl(doc.storage_path, 60);
    if (signed.error || !signed.data) return new NextResponse("Not found", { status: 404, headers });
    return NextResponse.redirect(signed.data.signedUrl, { status: 303, headers });
  } catch (e) {
    if (e instanceof AuthzError) return new NextResponse("Not found", { status: 404, headers });
    console.error("[document]", (e as Error).message);
    return new NextResponse("Something went wrong", { status: 500, headers });
  }
}
