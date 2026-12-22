/**
 * The platform administrator inside a bureau, from the command line (docs/plans/threeroots-production-mark.md; docs/ops/platform-administrator.md).
 *
 *   npx tsx scripts/platform-admin.ts create --bureau THREEROOTS --email <address> --name "<name>" --operator "<who is running this>" --reason "<why>" --confirm THREEROOTS [--dry-run]
 *   npx tsx scripts/platform-admin.ts on     --bureau THREEROOTS --email <address> --operator "<who>" --reason "<why>" --confirm THREEROOTS [--dry-run]
 *   npx tsx scripts/platform-admin.ts off    --bureau THREEROOTS --email <address> --operator "<who>" --reason "<why>" --confirm THREEROOTS [--dry-run]
 *
 * It writes to the database named by DATABASE_URL, so check which one that is first. --confirm must repeat the bureau code exactly. --dry-run says what would happen and changes nothing. It never prints a
 * password, an email or a name back, and the person sets their own password through the "forgot password" link once it is switched on.
 */
import "dotenv/config";
import { db } from "../src/lib/db";
import { createPlatformAdmin, setPlatformAdminActive } from "../src/server/services/platform-admin";

function parse(argv: string[]) {
  const [command, ...rest] = argv;
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--")) throw new Error(`Unexpected argument: ${a}`);
    const key = a.slice(2);
    if (key === "dry-run") flags[key] = true;
    else {
      const val = rest[++i];
      if (val === undefined || val.startsWith("--")) throw new Error(`--${key} needs a value.`);
      flags[key] = val;
    }
  }
  return { command, flags };
}

async function main() {
  const { command, flags } = parse(process.argv.slice(2));
  if (!["create", "on", "off"].includes(command ?? "")) throw new Error("Say what to do: create, on or off.");
  const text = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : "");
  const bureau = text("bureau");
  if (!bureau) throw new Error("Give --bureau, the company code of the bureau.");
  if (text("confirm") !== bureau) throw new Error("--confirm must repeat the bureau code exactly, to show this is the company you mean.");

  if (flags["dry-run"]) {
    console.log(`DRY RUN: would ${command === "create" ? "create a platform administrator (switched OFF)" : `switch the platform administrator ${command.toUpperCase()}`} in the bureau ${bureau}. Nothing was changed.`);
    return;
  }
  const common = { bureauCode: bureau, operator: text("operator"), reason: text("reason") };
  if (command === "create") {
    const r = await createPlatformAdmin({ ...common, email: text("email"), name: text("name") });
    console.log(`Created the platform administrator ${r.userId} in ${bureau}, switched OFF. Switch it on when you need to sign in.`);
  } else {
    const r = await setPlatformAdminActive({ ...common, email: text("email"), active: command === "on" });
    console.log(`The platform administrator ${r.userId} in ${bureau} is now switched ${r.active ? "ON" : "OFF"}.`);
  }
}

main()
  .catch((e) => {
    console.error(`Stopped: ${(e as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
