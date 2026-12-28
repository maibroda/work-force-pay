/**
 * Seals the bank, tax and pension numbers written before sealing existed (docs/plans/d8-backfill-script.md). A dry run unless --apply is given.
 *
 *   npx tsx scripts/backfill-sealed.ts                          counts, every company
 *   npx tsx scripts/backfill-sealed.ts --company <code or id>   counts, one company
 *   npx tsx scripts/backfill-sealed.ts --company <code or id> --apply --database <typed to confirm> --backup <file>
 *
 * Before applying: `npm run db:backup`, then `npm run db:restore-check -- <file>`. This script cannot tell whether a backup restores, and losing the master key afterwards loses
 * the numbers for good.
 *
 * It prints counts only. An unexpected error is reported by its kind, never its text: a database error can quote the values it was given. A value that does not read back
 * is the exception: that text names the column and row and no value.
 */
import "dotenv/config";
import { db } from "../src/lib/db";
import { applyRefusals, targetOf } from "../src/lib/backfill-guard";
import { planSealing, ReadBackError, sealCompany, type Count } from "../src/server/services/backfill-sealed";
import { FieldKeyError } from "../src/server/services/field-keys";

const argv = process.argv.slice(2);
const option = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : undefined;
};
const show = (counts: Count[]) => (counts.length ? counts.map((c) => `    ${c.table}.${c.column}: ${c.plain}`).join("\n") : "    none");

async function main() {
  const known = new Set(["--company", "--apply", "--database", "--backup"]);
  const unknown = argv.filter((a) => a.startsWith("--") && !known.has(a));
  if (unknown.length) return refuse([`Unknown option: ${unknown.join(", ")}`]);

  const target = targetOf(process.env.DATABASE_URL);
  if (!target) return refuse(["DATABASE_URL could not be read, so the database is unknown."]);
  console.log(`Database: ${target.where}`);

  const wanted = option("--company");
  const apply = argv.includes("--apply");
  if (apply) {
    if (!wanted) return refuse(["Apply one company at a time: --company <code or id>"]);
    const reasons = applyRefusals({ databaseUrl: process.env.DATABASE_URL, database: option("--database"), backup: option("--backup"), env: process.env, now: new Date() });
    if (reasons.length) return refuse(reasons);
  }

  const companies = await db.organization.findMany({ where: wanted ? { OR: [{ id: wanted }, { code: wanted }] } : {}, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } });
  if (!companies.length) return refuse(["No such company."]);

  for (const company of companies) {
    console.log(`\n${company.code} · ${company.name}`);
    if (!apply) {
      const plan = await planSealing(company.id);
      console.log(`  company key: ${plan.key}`);
      console.log(`  plain values that would be sealed:\n${show(plan.counts)}`);
    } else {
      const result = await sealCompany(company.id);
      console.log(`  sealed:\n${show(result.sealed)}`);
      console.log(`  rows skipped because they changed while it ran: ${result.skipped}`);
      console.log(`  plain values left: ${result.left}${result.left ? " (run it again)" : ""}`);
    }
  }
  if (!apply) console.log("\nDry run: nothing was changed.");
}

function refuse(reasons: string[]) {
  console.error(["Refused. Nothing was changed.", ...reasons.map((r) => ` - ${r}`)].join("\n"));
  process.exitCode = 1;
}

main()
  .catch((e: unknown) => {
    const code = (e as { code?: unknown })?.code;
    console.error(e instanceof FieldKeyError ? `Refused: ${e.message}` : e instanceof ReadBackError ? `Stopped: ${e.message}` : `Stopped: ${(e as Error)?.constructor?.name ?? "error"}${typeof code === "string" ? ` ${code}` : ""}. The batch in progress was cancelled.`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
