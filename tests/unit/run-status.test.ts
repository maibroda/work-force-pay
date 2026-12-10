import fs from "node:fs";
import path from "node:path";
import { RunStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  RUN_LIFECYCLE,
  RUN_OUTSIDE_LIFECYCLE,
  makeRunStatusSets,
  runStatusRank,
  runStatusesBefore,
  runStatusesFrom,
  isRunFrom,
} from "@/lib/run-status";

/**
 * One place decides which payroll-run statuses count as "calculated or later", "approved or later" and "posted (locked or later)".
 * Before this, about twenty-five places each spelled the list out by hand, so adding a status (Reviewed, Reconciled, Archived) would
 * have silently dropped those runs from payslips, the ledger, billing, bank files, profitability and the period close.
 */

describe("every payroll-run status is accounted for", () => {
  it("each RunStatus value in the schema is either in the lifecycle or deliberately outside it, exactly once", () => {
    const all = Object.values(RunStatus) as string[];
    const classified = [...RUN_LIFECYCLE, ...RUN_OUTSIDE_LIFECYCLE] as string[];
    expect([...classified].sort()).toEqual([...all].sort());
    expect(new Set(classified).size).toBe(classified.length);
  });
  it("a superseded run is outside the lifecycle: it has no rank and is in none of the 'from' sets", () => {
    expect(runStatusRank("SUPERSEDED")).toBe(-1);
    for (const m of ["CALCULATED", "APPROVED", "LOCKED"] as const) expect(runStatusesFrom(m)).not.toContain("SUPERSEDED");
    expect(isRunFrom("SUPERSEDED", "CALCULATED")).toBe(false);
  });
});

/**
 * CHANGED in payroll governance step 1, on purpose: Reviewed, Reconciled and Archived joined the order, each in its place, so the sets below now
 * include them (the lists these replaced were calculated-or-later = 5 statuses, approved-or-later = 3, locked-or-later = 2, before-locked = 4).
 * The block after this one pins the part that must NOT change: where the six statuses that existed before sit.
 */
describe("the sets, with Reviewed, Reconciled and Archived in their places", () => {
  it("calculated or later", () => expect(runStatusesFrom("CALCULATED")).toEqual(["CALCULATED", "REVIEWED", "PENDING_APPROVAL", "APPROVED", "LOCKED", "PAID", "RECONCILED", "ARCHIVED"]));
  it("approved or later (payslips, portal, cost reports)", () => expect(runStatusesFrom("APPROVED")).toEqual(["APPROVED", "LOCKED", "PAID", "RECONCILED", "ARCHIVED"]));
  it("locked or later: the posted runs (ledger, billing, bank files, remittances, profitability)", () => expect(runStatusesFrom("LOCKED")).toEqual(["LOCKED", "PAID", "RECONCILED", "ARCHIVED"]));
  it("before locked: the runs still in preparation or awaiting lock", () => expect(runStatusesBefore("LOCKED")).toEqual(["DRAFT", "CALCULATED", "REVIEWED", "PENDING_APPROVAL", "APPROVED"]));
  it("the order used to show a month's state", () => expect(RUN_LIFECYCLE.map(runStatusRank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]));
  it("isRunFrom agrees with the sets", () => {
    expect(isRunFrom("APPROVED", "APPROVED")).toBe(true);
    expect(isRunFrom("PENDING_APPROVAL", "APPROVED")).toBe(false);
    expect(isRunFrom("PAID", "LOCKED")).toBe(true);
    expect(isRunFrom("CALCULATED", "LOCKED")).toBe(false);
  });
});

describe("the six statuses that existed before step 1 are in exactly the sets they were in", () => {
  // The lists step 0 replaced, written out once more here as the record of what must not change for existing runs.
  const before = {
    CALCULATED: ["CALCULATED", "PENDING_APPROVAL", "APPROVED", "LOCKED", "PAID"],
    APPROVED: ["APPROVED", "LOCKED", "PAID"],
    LOCKED: ["LOCKED", "PAID"],
  } as const;
  const old = ["DRAFT", "CALCULATED", "PENDING_APPROVAL", "APPROVED", "LOCKED", "PAID"];
  it.each(["CALCULATED", "APPROVED", "LOCKED"] as const)("membership of each old status in 'from %s' is unchanged", (m) => {
    for (const s of old) expect(isRunFrom(s, m), `${s} in from ${m}`).toBe((before[m] as readonly string[]).includes(s));
  });
  it("the old statuses keep their relative order", () => {
    const ranks = old.map(runStatusRank);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });
  it("a Reviewed run is not 'approved or later' and not posted; a Reconciled or Archived run still is", () => {
    expect(isRunFrom("REVIEWED", "APPROVED")).toBe(false);
    expect(isRunFrom("REVIEWED", "LOCKED")).toBe(false);
    expect(isRunFrom("RECONCILED", "LOCKED")).toBe(true);
    expect(isRunFrom("ARCHIVED", "APPROVED")).toBe(true);
  });
});

describe("a status added later lands in the right sets without touching any call site", () => {
  // The order the payroll-governance plan gives: Reviewed after Calculated, Reconciled and Archived after Locked.
  const future = makeRunStatusSets(["DRAFT", "CALCULATED", "REVIEWED", "PENDING_APPROVAL", "APPROVED", "LOCKED", "PAID", "RECONCILED", "ARCHIVED"]);
  it("Reconciled and Archived runs are still 'posted', 'approved or later' and 'calculated or later'", () => {
    for (const m of ["CALCULATED", "APPROVED", "LOCKED"] as const) {
      expect(future.from(m)).toContain("RECONCILED");
      expect(future.from(m)).toContain("ARCHIVED");
    }
  });
  it("a Reviewed run is not yet approved, so it is not in 'approved or later' or 'posted', but it is 'before locked'", () => {
    expect(future.from("APPROVED")).not.toContain("REVIEWED");
    expect(future.from("LOCKED")).not.toContain("REVIEWED");
    expect(future.from("CALCULATED")).toContain("REVIEWED");
    expect(future.before("LOCKED")).toContain("REVIEWED");
  });
  it("Reconciled and Archived are not 'before locked', so they never count as payroll still in flight", () => {
    expect(future.before("LOCKED")).not.toContain("RECONCILED");
    expect(future.before("LOCKED")).not.toContain("ARCHIVED");
  });
});

/**
 * The guard: no source file may spell out a run-status list by hand again. A hand-written ["LOCKED", "PAID"] is exactly how a
 * Reconciled run would vanish from a report. Lists of the PAY PERIOD's status (which has CLOSED and is not changing) are not run
 * lists, and a line that reads period.status is not a run list either.
 */
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}
const HAND_WRITTEN_RUN_LISTS: RegExp[] = [
  /"LOCKED",\s*"PAID"(?!\s*,\s*"CLOSED")/, // ["LOCKED","PAID"] and ["APPROVED","LOCKED","PAID"]
  /"PAID",\s*"LOCKED"/,
  /"LOCKED"\s*\|\|\s*[\w.]+\s*===\s*"PAID"/, // x === "LOCKED" || x === "PAID"
  /!==\s*"LOCKED"\s*&&\s*[\w.]+\s*!==\s*"PAID"/,
  /"CALCULATED",\s*"PENDING_APPROVAL",\s*"APPROVED",\s*"LOCKED"/,
  /"DRAFT",\s*"CALCULATED",\s*"PENDING_APPROVAL",\s*"APPROVED"(?!\s*,\s*"(?:SENT|REJECTED))/,
];
/** Lines that look like a run list but are about the pay PERIOD's status. Each needs its reason written here; do not add a run list. */
const PAY_PERIOD_LINES: Array<{ file: string; text: string; why: string }> = [
  { file: "app/(app)/payroll/periods/page.tsx", text: '["LOCKED", "PAID"].includes(p.status)', why: "p is a pay period (its status has CLOSED), shown the unlock button" },
];
describe("no hand-written run-status lists remain in the source", () => {
  it("every run-status list goes through src/lib/run-status.ts", () => {
    const root = path.resolve(__dirname, "../../src");
    const offenders: string[] = [];
    for (const file of sourceFiles(root)) {
      if (file.endsWith(path.join("lib", "run-status.ts"))) continue;
      const rel = path.relative(root, file).split(path.sep).join("/");
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, i) => {
        if (/[pP]eriod\??\.status/.test(line)) return; // a pay-period list, not a run list
        if (PAY_PERIOD_LINES.some((x) => x.file === rel && line.includes(x.text))) return;
        if (HAND_WRITTEN_RUN_LISTS.some((re) => re.test(line))) offenders.push(`${rel}:${i + 1}  ${line.trim().slice(0, 110)}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
