import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { freshDb } from "./harness";

/** The hosted check scripts must pass on the migrations locally before they are run against Supabase. */
const run = async (file: string) => {
  const db = await freshDb();
  try {
    await db.exec(readFileSync(path.resolve(__dirname, "../../supabase/tests", file), "utf8"));
    return "no result raised";
  } catch (e) {
    return (e as Error).message;
  }
};

describe("hosted check scripts", () => {
  for (const f of ["hosted_isolation_check.sql", "hosted_recruitment_check.sql", "hosted_m3_check.sql"]) {
    it(`${f} reports no failures`, async () => {
      const out = await run(f);
      expect(out).toMatch(/RESULTS \(rolled back, nothing persisted\): \d+ checks, 0 failed/);
    });
  }
});
