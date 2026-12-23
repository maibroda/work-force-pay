import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emailsInAuditCalls } from "../audit-email-scan";

/**
 * Guard for docs/plans/audit-no-user-email.md: no call to logAudit may put an email address into the entry it writes.
 * The audit log is append-only and sealed, so an address written there can never be erased. A list of field NAMES such as
 * ["name", "email", "role"] is fine (that is what the log should hold); a key or a value that carries an address is not.
 * The first argument of logAudit is the acting person's context and is not stored, so only the entry (second argument) is read.
 * This reads the words of each call, so it cannot see inside a whole record (newValue: vendor). Those are covered by the mask
 * inside logAudit itself (tests/unit/audit-personal-mask.test.ts, docs/plans/audit-no-personal-values.md).
 */

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("the scanner itself", () => {
  it("flags an address in the old or new values, and in a reason built from one", () => {
    expect(emailsInAuditCalls(`await logAudit(ctx, { action: "A_ONE", entity: "User", newValue: { email: u.email, role: u.role } });`)).toEqual(["A_ONE"]);
    expect(emailsInAuditCalls(`await logAudit(ctx, { action: "A_TWO", entity: "User", newValue: { to: ctx.email, live } });`)).toEqual(["A_TWO"]);
    expect(emailsInAuditCalls(`await logAudit(ctx, { action: "A_THREE", entity: "User", newValue: { email } });`)).toEqual(["A_THREE"]);
    expect(emailsInAuditCalls("await logAudit(ctx, { action: \"A_FOUR\", entity: \"User\", reason: `sent to ${u.email}` });")).toEqual(["A_FOUR"]);
  });

  it("allows field names, the acting person's context, and entries with no address", () => {
    expect(emailsInAuditCalls(`await logAudit(ctx, { action: "OK_ONE", entity: "User", newValue: { role: "X", fields: ["name", "email", "role"] } });`)).toEqual([]);
    expect(emailsInAuditCalls(`await logAudit({ ...ctx, email: user.email }, { action: "OK_TWO", entity: "User", newValue: { live } });`)).toEqual([]);
    expect(emailsInAuditCalls(`await logAudit(ctx, { action: "OK_THREE", entity: "PayrollRun", newValue: { sent: 3, noEmail: 1 } }, tx);`)).toEqual([]);
  });
});

describe("no audit call writes an email address", () => {
  it("every logAudit entry in src is free of addresses with no exceptions", () => {
    const root = join(__dirname, "..", "..", "src");
    const offenders: string[] = [];
    for (const f of sourceFiles(root)) {
      for (const action of emailsInAuditCalls(readFileSync(f, "utf8"))) {
        offenders.push(`${f.slice(root.length - 3).replace(/\\/g, "/")}: ${action}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
