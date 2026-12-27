import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// docs/plans/statement-upload-proof.md: a statement line proves a payment only when it gives a status, so the upload screen has to ask for one.
describe("the salary payment reconciliation upload screen", () => {
  const page = readFileSync(join(process.cwd(), "src/app/(app)/payments/reconciliation/page.tsx"), "utf8");

  it("names the status column in its label and shows it in its example", () => {
    expect(page).toContain("Statement CSV (account_number,amount,reference,status)");
    expect(page).toMatch(/placeholder: "account_number,amount,reference,status\\n[^"]*,PAID"/);
  });
});
