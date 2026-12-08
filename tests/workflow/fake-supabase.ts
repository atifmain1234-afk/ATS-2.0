import type { PGlite } from "@electric-sql/pglite";

/**
 * A minimal stand-in for the supabase-js client, backed by PGlite running the REAL migrations.
 * Every statement runs as the signed-in user (role `authenticated` + JWT claims), so RLS, grants, triggers
 * and constraints decide exactly as on Supabase. Only the query-builder subset our server code uses is
 * implemented; anything else throws so a test can never pass by silently ignoring a call.
 * Storage keeps file bytes in memory; object rows go through storage.objects and its RLS policies.
 */
type Err = { message: string; code?: string };
type Res = { data: unknown; error: Err | null; count?: number | null };
type User = { id: string };

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`fake-supabase: unsupported identifier "${s}"`);
  return `"${s}"`;
};

function normalise(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(normalise);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalise(x)]));
  return v;
}
const param = (v: unknown) => (v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);

async function run(db: PGlite, user: User, sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[]; err: Err | null }> {
  try {
    const rows = await db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user.id, role: "authenticated" })]);
      await tx.exec("set local role authenticated");
      return (await tx.query<Record<string, unknown>>(sql, params)).rows;
    });
    return { rows: rows.map((r) => normalise(r) as Record<string, unknown>), err: null };
  } catch (e) {
    const x = e as { message: string; code?: string };
    return { rows: [], err: { message: x.message, code: x.code } };
  }
}

function selectList(cols: string): string {
  return cols.split(",").map((c) => c.trim()).filter(Boolean).map((c) => {
    if (c === "*") return "*";
    let alias: string | null = null;
    let expr = c;
    const m = c.match(/^([a-z_][a-z0-9_]*):(.+)$/);
    if (m) { alias = m[1]; expr = m[2]; }
    const jp = expr.match(/^([a-z_][a-z0-9_]*)->>([a-zA-Z_][a-zA-Z0-9_]*)$/);
    if (jp) return `${ident(jp[1])}->>'${jp[2]}' as "${alias ?? jp[2]}"`;
    const jo = expr.match(/^([a-z_][a-z0-9_]*)->([a-zA-Z_][a-zA-Z0-9_]*)$/);
    if (jo) return `${ident(jo[1])}->'${jo[2]}' as "${alias ?? jo[2]}"`;
    if (expr.includes("(")) throw new Error(`fake-supabase: embedded resources are not supported ("${c}")`);
    return alias ? `${ident(expr)} as "${alias}"` : ident(expr);
  }).join(", ");
}

class Query implements PromiseLike<Res> {
  private op: "select" | "insert" | "update" | "delete" | null = null;
  private cols = "*";
  private returning: string | null = null;
  private where: string[] = [];
  private params: unknown[] = [];
  private orderBy: string[] = [];
  private lim: number | null = null;
  private one: "single" | "maybe" | null = null;
  private countMode = false;
  private head = false;
  private off: number | null = null;
  private payload: Record<string, unknown>[] = [];
  private patch: Record<string, unknown> = {};
  private conflict: string | null = null;

  constructor(private db: PGlite, private user: User, private table: string) { ident(table); }

  private p(v: unknown) { this.params.push(param(v)); return `$${this.params.length}`; }
  /** Arrays for "= any($n)" are passed as Postgres arrays, not JSON. */
  private pa(v: unknown[]) { this.params.push(v); return `$${this.params.length}`; }

  select(cols = "*", opts?: { count?: "exact"; head?: boolean }) {
    if (this.op === null) { this.op = "select"; this.cols = cols; if (opts?.count) this.countMode = true; if (opts?.head) this.head = true; }
    else this.returning = cols;
    return this;
  }
  insert(v: Record<string, unknown> | Record<string, unknown>[]) { this.op = "insert"; this.payload = Array.isArray(v) ? v : [v]; return this; }
  upsert(v: Record<string, unknown> | Record<string, unknown>[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    if (!o.ignoreDuplicates || !o.onConflict) throw new Error("fake-supabase: only upsert(..., { onConflict, ignoreDuplicates: true }) is supported");
    this.op = "insert"; this.payload = Array.isArray(v) ? v : [v]; this.conflict = o.onConflict.split(",").map((c) => ident(c.trim())).join(", "); return this;
  }
  update(v: Record<string, unknown>) { this.op = "update"; this.patch = v; return this; }
  delete() { this.op = "delete"; return this; }
  eq(c: string, v: unknown) { this.where.push(`${ident(c)} = ${this.p(v)}`); return this; }
  lt(c: string, v: unknown) { this.where.push(`${ident(c)} < ${this.p(v)}`); return this; }
  lte(c: string, v: unknown) { this.where.push(`${ident(c)} <= ${this.p(v)}`); return this; }
  gte(c: string, v: unknown) { this.where.push(`${ident(c)} >= ${this.p(v)}`); return this; }
  is(c: string, v: null) { if (v !== null) throw new Error("fake-supabase: is() supports null only"); this.where.push(`${ident(c)} is null`); return this; }
  in(c: string, v: unknown[]) { this.where.push(`${ident(c)} = any(${this.pa(v)})`); return this; }
  /** PostgREST or-filter subset: col.eq.v, col.lt.v, col.in.(a,b), and(...) groups. */
  or(expr: string) {
    const parts = (s: string): string[] => {
      const out: string[] = []; let depth = 0; let cur = "";
      for (const ch of s) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch; }
      if (cur) out.push(cur);
      return out;
    };
    const cond = (s: string): string => {
      const g = s.match(/^and\((.*)\)$/);
      if (g) return `(${parts(g[1]).map(cond).join(" and ")})`;
      if (/^[a-z_]+\.is\.null$/.test(s)) return `${ident(s.split(".")[0])} is null`;
      const m = s.match(/^([a-z_]+)\.(eq|lt|in|ilike)\.(.*)$/);
      if (!m) throw new Error(`fake-supabase: unsupported or() term "${s}"`);
      if (m[2] === "in") return `${ident(m[1])} = any(${this.pa(m[3].replace(/^\(|\)$/g, "").split(","))})`;
      if (m[2] === "ilike") return `${ident(m[1])} ilike ${this.p(m[3].replace(/\*/g, "%"))}`;
      return `${ident(m[1])} ${m[2] === "eq" ? "=" : "<"} ${this.p(m[3])}`;
    };
    this.where.push(`(${parts(expr).map(cond).join(" or ")})`);
    return this;
  }
  order(c: string, o?: { ascending?: boolean }) { this.orderBy.push(`${ident(c)} ${o?.ascending === false ? "desc" : "asc"}`); return this; }
  limit(n: number) { this.lim = n; return this; }
  range(from: number, to: number) { this.off = from; this.lim = to - from + 1; return this; }
  single() { this.one = "single"; return this; }
  maybeSingle() { this.one = "maybe"; return this; }

  private sql(): string {
    const t = `public.${ident(this.table)}`;
    const w = this.where.length ? ` where ${this.where.join(" and ")}` : "";
    const ret = this.returning ? ` returning ${selectList(this.returning)}` : "";
    switch (this.op) {
      case "select":
        if (this.countMode) return `select count(*)::int as count from ${t}${w}`;
        return `select ${selectList(this.cols)} from ${t}${w}${this.orderBy.length ? ` order by ${this.orderBy.join(", ")}` : ""}${this.lim !== null ? ` limit ${this.lim}` : ""}${this.off !== null ? ` offset ${this.off}` : ""}`;
      case "insert": {
        const keys = Object.keys(this.payload[0]);
        const values = this.payload.map((r) => `(${keys.map((k) => this.p(r[k])).join(", ")})`).join(", ");
        return `insert into ${t} (${keys.map(ident).join(", ")}) values ${values}${this.conflict ? ` on conflict (${this.conflict}) do nothing` : ""}${ret}`;
      }
      case "update": {
        const sets = Object.entries(this.patch).map(([k, v]) => `${ident(k)} = ${this.p(v)}`).join(", ");
        return `update ${t} set ${sets}${w}${ret}`;
      }
      case "delete": return `delete from ${t}${w}${ret}`;
      default: throw new Error("fake-supabase: no operation");
    }
  }

  async exec(): Promise<Res> {
    const sql = this.sql();
    const { rows, err } = await run(this.db, this.user, sql, this.params);
    if (err) return { data: null, error: err };
    if (this.countMode) {
      const count = Number(rows[0].count);
      if (this.head) return { data: null, error: null, count };
      this.countMode = false; // same filters, now fetch the rows
      const d = await run(this.db, this.user, this.sql(), this.params);
      return d.err ? { data: null, error: d.err } : { data: d.rows, error: null, count };
    }
    if ((this.op === "update" || this.op === "insert" || this.op === "delete") && !this.returning) return { data: null, error: null };
    if (this.one) {
      if (rows.length > 1 || (this.one === "single" && rows.length === 0)) return { data: null, error: { message: `JSON object requested, ${rows.length} rows returned`, code: "PGRST116" } };
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  }
  then<A = Res, B = never>(ok?: ((v: Res) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.exec().then(ok, bad);
  }
}

export function fakeSupabase(db: PGlite, user: User, files: Map<string, Uint8Array>) {
  const objectVisible = async (name: string) => (await run(db, user, "select 1 from storage.objects where bucket_id = 'resumes' and name = $1", [name])).rows.length === 1;
  return {
    from: (t: string) => new Query(db, user, t),
    async rpc(fn: string, args: Record<string, unknown>): Promise<Res> {
      const named = Object.keys(args).map((k, i) => `${ident(k)} => $${i + 1}`).join(", ");
      const { rows, err } = await run(db, user, `select public.${ident(fn)}(${named}) as result`, Object.values(args).map(param));
      return err ? { data: null, error: err } : { data: rows[0].result, error: null };
    },
    storage: {
      from: (bucket: string) => {
        if (bucket !== "resumes") throw new Error("fake-supabase: unknown bucket");
        return {
          async upload(path: string, body: Uint8Array, o: { contentType?: string; upsert?: boolean } = {}) {
            if (o.upsert) throw new Error("fake-supabase: upsert not supported");
            const b = (await db.query<{ file_size_limit: number; allowed_mime_types: string[] }>("select file_size_limit, allowed_mime_types from storage.buckets where id = 'resumes'")).rows[0];
            if (body.length > Number(b.file_size_limit)) return { data: null, error: { message: "The object exceeded the maximum allowed size" } };
            if (!b.allowed_mime_types.includes(o.contentType ?? "")) return { data: null, error: { message: "mime type not supported" } };
            const { err } = await run(db, user, "insert into storage.objects (bucket_id, name) values ('resumes', $1)", [path]);
            if (err) return { data: null, error: err };
            files.set(path, body);
            return { data: { path }, error: null };
          },
          async download(path: string) {
            if (!(await objectVisible(path)) || !files.has(path)) return { data: null, error: { message: "Object not found" } };
            return { data: new Blob([files.get(path)! as BlobPart]), error: null };
          },
          async remove(paths: string[]) {
            const { rows, err } = await run(db, user, "delete from storage.objects where bucket_id = 'resumes' and name = any($1) returning name", [paths]);
            if (err) return { data: null, error: err };
            for (const r of rows) files.delete(String(r.name));
            return { data: rows.map((r) => ({ name: r.name })), error: null };
          },
          async createSignedUrl(path: string, ttl: number) {
            if (!(await objectVisible(path))) return { data: null, error: { message: "Object not found" } };
            return { data: { signedUrl: `https://storage.test/sign/${path}?ttl=${ttl}` }, error: null };
          },
        };
      },
    },
  };
}
