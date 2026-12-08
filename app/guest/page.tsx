
"use client";

import { useState } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";

export default function GuestPage() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function enterWorkspace() {
    setLoading(true);
    setError("");

    try {
      const supabase = createBrowserSupabase();

      const { data } = await supabase.auth.getUser();

      if (!data.user) {
        const { error } =
          await supabase.auth.signInAnonymously();

        if (error) throw error;
      }

      window.location.replace("/orgs");
    } catch {
      setError(
        "Could not start a guest session. Please try again."
      );
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <section className="panel w-full max-w-md p-8">
        <h1 className="text-2xl font-semibold">
          ATS 2.0
        </h1>

        <p className="mt-3 text-sm text-muted">
          Create a recruitment workspace without
          registering an account.
        </p>

        <p className="mt-3 text-sm text-muted">
          Guest access is tied to this browser.
          Use synthetic resumes for testing.
        </p>

        <button
          type="button"
          className="btn btn-primary mt-6 w-full"
          disabled={loading}
          onClick={enterWorkspace}
        >
          {loading
            ? "Opening workspace..."
            : "Enter workspace"}
        </button>

        {error && (
          <p role="alert" className="mt-3 text-sm">
            {error}
          </p>
        )}

        <a
          href="/demo"
          className="btn mt-3 w-full"
        >
          Explore sample demo
        </a>
      </section>
    </main>
  );
}
