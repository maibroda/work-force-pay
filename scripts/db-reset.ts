/**
 * `npm run db:reset`: drops every table, applies the migrations and loads the demo data. Prisma's own command asks nothing when forced, and the seed's check runs only
 * afterwards, so both checks run HERE, before anything is erased (docs/plans/reset-safety-check.md).
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { assertSeedTarget, PUBLISHED_DEMO_PASSWORD, seedPassword } from "../src/lib/seed-guard";

function main(): number {
  if (process.argv.length > 2) throw new Error("db:reset takes no options. Nothing was changed.");
  const target = assertSeedTarget(process.env);
  seedPassword(process.env, PUBLISHED_DEMO_PASSWORD); // the reset loads the demo data, which needs this: better to stop now than after erasing
  console.log(`→ Resetting database ${target}`);
  const prisma = path.join(process.cwd(), "node_modules", "prisma", "build", "index.js");
  // Prisma reads the same DATABASE_URL: it inherits this environment
  return spawnSync(process.execPath, [prisma, "migrate", "reset", "--force"], { stdio: "inherit" }).status ?? 1;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
