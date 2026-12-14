import Link from "next/link";
import { can } from "@/lib/auth/permissions";
import type { Ctx } from "@/lib/auth/context";
import { fmtDate, iso } from "@/lib/dates";
import { payrollSetupStatus, setupDateFor } from "@/server/services/payroll-setup";

/**
 * "Payroll setup": shown on the Payroll pages ONLY while a rule book is missing, so a payroll never starts and then fails on the first one it cannot find. It lists each of the four
 * rule books for the date of the first payroll that can still be run. The link goes to the screen where it is added; the Payroll rules link carries the start of that period so the form
 * opens with the date filled in (nothing is saved until a person with the settings permission submits it).
 */
export async function PayrollSetupCard({ ctx }: { ctx: Ctx }) {
  const when = await setupDateFor(ctx);
  const status = await payrollSetupStatus(ctx, when.date);
  if (status.ready) return null;
  const manage = can(ctx.role, "settings.manage");
  const start = iso(when.start);
  return (
    <section aria-label="Payroll setup" className="mb-4 rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <h2 className="font-semibold">Payroll setup: not ready for {when.periodName ?? `a payroll ending ${fmtDate(when.date)}`}</h2>
      <p className="mt-1">A payroll needs four rule books in place on the last day of the period, {fmtDate(when.date)}. These are not:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {status.items
          .filter((i) => i.state !== "OK")
          .map((i) => (
            <li key={i.kind}>
              {i.text}{" "}
              {manage ? (
                <Link className="font-medium underline" href={i.kind === "PAYROLL" ? `${i.href}?start=${start}` : i.href}>
                  Open {i.where.replace("Settings, ", "")}
                </Link>
              ) : (
                <span className="text-amber-900">Ask someone with the settings permission.</span>
              )}
            </li>
          ))}
      </ul>
    </section>
  );
}
