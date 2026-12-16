import Link from "next/link";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/server/services/_base";
import { peopleCheck } from "@/server/services/payroll-precheck";

const SHOWN = 12;

/**
 * "People check": before the first calculation of the earliest open period, which people's records would the payroll flag?
 * Read-only advice (docs/plans/payroll-precheck.md). It does not stop anyone calculating, and it cannot see the figure-dependent findings
 * (no rate for the days worked, a negative net, variance): those only appear once the payroll has been calculated.
 * Shown to anyone who may see payroll; each line links to the page that fixes it.
 */
export async function PeopleCheckCard({ ctx }: { ctx: Ctx }) {
  const period = await db.payrollPeriod.findFirst({
    where: { organizationId: ctx.orgId, status: "OPEN" },
    orderBy: { endDate: "asc" },
    select: { id: true },
  });
  if (!period) return null;
  const check = await peopleCheck(ctx, period.id);
  if (!check.peopleChecked) return null;
  const clean = check.findings.length === 0;
  const people = check.findings.filter((f) => f.employeeId);
  const shown = check.findings.slice(0, SHOWN);
  return (
    <section
      aria-label="People check"
      className={`mb-4 rounded border px-4 py-3 text-sm ${clean ? "border-green-300 bg-green-50 text-green-950" : check.critical ? "border-red-300 bg-red-50 text-red-950" : "border-amber-300 bg-amber-50 text-amber-950"}`}
    >
      <h2 className="font-semibold">
        People check for {check.periodName}: {clean ? `${check.peopleChecked} people checked, nothing to fix` : `${check.peopleChecked} people checked, ${check.peopleNeedingAttention} need attention`}
      </h2>
      {!clean && (
        <>
          <p className="mt-1">
            This is what the payroll would flag in these records. You can still calculate; critical items will block approval, as today.
            {people.length > SHOWN || check.findings.length > SHOWN ? ` Showing the first ${SHOWN} of ${check.findings.length}.` : ""}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {shown.map((f, i) => (
              <li key={`${f.code}-${f.employeeId ?? "all"}-${i}`}>
                <span className="font-medium">{f.severity === "CRITICAL" ? "Fix: " : f.severity === "WARNING" ? "Check: " : "Note: "}</span>
                {f.message}{" "}
                {f.fixHref && (
                  <Link className="font-medium underline" href={f.fixHref}>
                    Open
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-2 text-xs opacity-80">
        This checks the people&apos;s records only. Pay figures (no rate for the days worked, a negative net pay, large changes from last month) can only be checked once the payroll is calculated.
      </p>
    </section>
  );
}
