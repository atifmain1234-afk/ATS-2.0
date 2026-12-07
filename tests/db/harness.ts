import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * Runs the REAL migration files on an in-process Postgres (PGlite).
 * Supabase-provided pieces are stubbed minimally and faithfully:
 *   - roles anon / authenticated
 *   - auth.users, auth.uid() reading the JWT `sub` claim exactly like Supabase does
 * Limits: Supabase Auth, PostgREST and Storage services are not running here. See docs/phase1-report.md.
 */
export const MIGRATIONS_DIR = path.resolve(__dirname, "../../supabase/migrations");

const SUPABASE_STUBS = `
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, confirmation_sent_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  ), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- Supabase Storage tables (the parts our policies touch). RLS is on, as in Supabase.
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text not null, owner uuid default auth.uid(), created_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
`;

export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_STUBS);
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));
  }
  return db;
}

/**
 * Adds a user. By default the user proved control of the mailbox (a confirmation email was sent and
 * confirmed), as on a project with "Confirm email" on. `autoconfirmed` mimics a project with it off:
 * Supabase sets email_confirmed_at at sign-up but never sends a confirmation email.
 */
export async function addUser(db: PGlite, id: string, email: string, verification: "verified" | "autoconfirmed" | "unconfirmed" = "verified") {
  const confirmed = verification === "unconfirmed" ? null : new Date().toISOString();
  const sent = verification === "verified" ? new Date().toISOString() : null;
  await db.query("insert into auth.users (id, email, email_confirmed_at, confirmation_sent_at) values ($1, $2, $3, $4)", [id, email, confirmed, sent]);
}

export type Who = { id: string } | "anon";

/** Runs SQL as a Supabase client would: role authenticated (or anon) with the user's JWT claims. Always rolled back unless commit=true. */
export async function as<T = Record<string, unknown>>(db: PGlite, who: Who, sql: string, params: unknown[] = [], commit = true): Promise<{ rows: T[]; affectedRows: number }> {
  return db.transaction(async (tx) => {
    if (who === "anon") {
      await tx.exec("set local role anon");
    } else {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.id, role: "authenticated" })]);
      await tx.exec("set local role authenticated");
    }
    const r = await tx.query<T>(sql, params);
    if (!commit) await tx.rollback();
    return { rows: r.rows, affectedRows: r.affectedRows ?? 0 };
  });
}

/** Resolves to the Postgres error message, or null if the statement succeeded. */
export async function denied(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
