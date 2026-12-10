import { execSync } from "node:child_process";
import { config } from "dotenv";
import { TEST_FIELD_KEYS } from "./test-keys";

export default function setup() {
  config();
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set to run tests (see .env.example).");
  if (url === process.env.DATABASE_URL)
    throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL — tests reset the database.");
  // the seed writes sealed bank numbers, so it needs a master key: the TEST one (never the development key in .env, whose sealed keys the tests could not open)
  const env = { ...process.env, DATABASE_URL: url, ...TEST_FIELD_KEYS };
  if (!process.env.WFP_SKIP_MIGRATE) execSync("npx prisma migrate deploy", { stdio: "inherit", env });
  execSync("npx tsx prisma/seed.ts", { stdio: "inherit", env });
}
