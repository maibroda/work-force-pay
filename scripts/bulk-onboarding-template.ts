/**
 * Writes the bulk onboarding workbook (docs/plans/bulk-onboarding.md, phase 1). Reads and writes nothing in the database.
 *
 *   npm run onboarding:template                                  -> docs/bulk-onboarding/WorkforcePay-onboarding-template.xlsx (payroll only)
 *   npm run onboarding:template -- --modules hr,billing          -> with the HR and billing columns shown
 *   npm run onboarding:template -- --sample                      -> filled with the fictional example of two clients
 *   npm run onboarding:template -- --out path/to/file.xlsx
 */
import fs from "node:fs";
import path from "node:path";
import { buildTemplate } from "../src/lib/bulk-onboarding/template";
import { schemaHash, TEMPLATE_VERSION, type ModuleKey } from "../src/lib/bulk-onboarding/schema";

const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const modules = (value("--modules") ?? "").split(",").map((m) => m.trim()).filter(Boolean);
for (const m of modules) if (m !== "hr" && m !== "billing") throw new Error(`Unknown module "${m}". Use hr, billing, or both separated by a comma.`);
const sample = args.includes("--sample");
const out = path.resolve(value("--out") ?? `docs/bulk-onboarding/WorkforcePay-onboarding-${sample ? "SAMPLE" : "template"}.xlsx`);

(async () => {
  const buffer = await buildTemplate({ modules: modules as ModuleKey[], sample });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buffer);
  console.log(`Wrote ${out} (template version ${TEMPLATE_VERSION}, schema ${schemaHash().slice(0, 12)}, ${modules.length ? modules.join(" + ") : "payroll only"}${sample ? ", with the fictional sample" : ""}).`);
})();
