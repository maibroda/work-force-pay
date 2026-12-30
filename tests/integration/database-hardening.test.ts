import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";

/**
 * docs/plans/database-hardening.md. The app reaches the database as the owner of its tables, so row rules do not restrict it; they are there so that any OTHER database role (a
 * grant made by mistake, a data service switched on) reads nothing. A new table or function has to keep to this, and this test is what says so.
 */
describe("the database", () => {
  it("has row rules on for every table", async () => {
    const off = await db.$queryRaw<{ name: string }[]>`
      SELECT c.relname::text AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity ORDER BY 1`;
    expect(off.map((t) => t.name)).toEqual([]); // a new table: add ALTER TABLE "Name" ENABLE ROW LEVEL SECURITY; to its migration
  });

  it("fixes the search path of every function of ours", async () => {
    const loose = await db.$queryRaw<{ name: string }[]>`
      SELECT p.proname::text AS name FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
        AND NOT coalesce(array_to_string(p.proconfig, ','), '') LIKE '%search_path=%'
      ORDER BY 1`;
    expect(loose.map((f) => f.name)).toEqual([]); // a new function: end it with SET search_path = public, pg_temp
  });
});
