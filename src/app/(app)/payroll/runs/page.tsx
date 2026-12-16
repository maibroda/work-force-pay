import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listRuns } from "@/server/services/payroll";
import { exceptionReviewTracking } from "@/server/services/sole-operator";
import { waiverFollowUpTracking } from "@/server/services/reconciliation-waiver";
import { naira } from "@/lib/money";
import { PageHeader, Section } from "@/components/page";
import { PayrollSetupCard } from "../setup-card";
import { PeopleCheckCard } from "../people-check-card";
import { RunStatusBadge, StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

export default async function RunsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await requirePage("payroll.view");
  const sp = await searchParams;
  const all = await listRuns(ctx);
  // archived payrolls are read-only history: hidden from the working list, one click away
  const runs = all.filter((r) => (sp.status ? r.status === sp.status : r.status !== "ARCHIVED"));
  const hidden = sp.status ? 0 : all.length - runs.length;
  const exceptions = await exceptionReviewTracking(ctx.orgId);
  const waived = await waiverFollowUpTracking(ctx.orgId);
  return (
    <>
      <PageHeader
        title={sp.status ? `Payroll runs — ${sp.status.replace("_", " ").toLowerCase()}` : "Payroll runs"}
        description="Regular runs can be recalculated any number of times while the period is open. Supplementary runs handle post-lock corrections."
      />
      <PayrollSetupCard ctx={ctx} />
      <PeopleCheckCard ctx={ctx} />
      {exceptions.outstanding > 0 && (
        <p className={`mb-3 rounded border px-3 py-2 text-sm ${exceptions.overdue > 0 ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
          {exceptions.outstanding} payroll(s) approved under the sole-operator exception still need an independent review
          {exceptions.overdue > 0 ? `, ${exceptions.overdue} of them overdue` : ""}. Open the payroll to see who can do it and by when.
        </p>
      )}
      {waived.open > 0 && (
        <p className={`mb-3 rounded border px-3 py-2 text-sm ${waived.overdue > 0 ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
          {waived.open} payroll(s) have a reconciliation waiver and still have to be tied out for real
          {waived.overdue > 0 ? `, ${waived.overdue} of them overdue` : ""}. A waiver never makes a payroll Reconciled.
        </p>
      )}
      <nav aria-label="Filter runs by step" className="no-print mb-3 flex flex-wrap gap-2 text-sm">
        {[
          { status: undefined, label: "All runs" },
          { status: "PENDING_APPROVAL", label: "Awaiting approval" },
          { status: "APPROVED", label: "Approved, ready to lock" },
          { status: "ARCHIVED", label: "Archived" },
        ].map((f) => (
          <Link
            key={f.label}
            href={f.status ? `/payroll/runs?status=${f.status}` : "/payroll/runs"}
            aria-current={(sp.status ?? undefined) === f.status ? "true" : undefined}
            className={(sp.status ?? undefined) === f.status ? "rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground" : "rounded-full border px-3 py-1 text-muted-foreground hover:text-foreground"}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {hidden > 0 && (
        <p className="mb-3 text-sm text-muted-foreground">
          {hidden} archived payroll(s) are hidden from this list. They are read-only and nothing in them was deleted: see them under Archived.
        </p>
      )}
      <Section title={`${runs.length} run(s)`} flush>
        <Table>
          <THead>
            <TR>
              <TH>Period</TH>
              <TH>Run</TH>
              <TH>Type</TH>
              <TH className="text-right">Employees</TH>
              <TH className="text-right">Gross</TH>
              <TH className="text-right">Net</TH>
              <TH className="text-right">PAYE</TH>
              <TH className="text-right">Employer pension</TH>
              <TH className="text-right">Calcs</TH>
              <TH>Status</TH>
            </TR>
          </THead>
          <TBody>
            {runs.map((r) => (
              <TR key={r.id}>
                <TD>
                  <Link className="font-medium text-primary hover:underline" href={`/payroll/runs/${r.id}`}>
                    {r.period.name}
                  </Link>
                </TD>
                <TD>#{r.runNumber}</TD>
                <TD>
                  <StatusBadge status={r.type} />
                </TD>
                <TD className="text-right">{r.employeeCount}</TD>
                <TD className="text-right">{naira(r.totalGross)}</TD>
                <TD className="text-right">{naira(r.totalNet)}</TD>
                <TD className="text-right">{naira(r.totalPaye)}</TD>
                <TD className="text-right">{naira(r.totalEmployerPension)}</TD>
                <TD className="text-right">{r.calculationCount}</TD>
                <TD>
                  <RunStatusBadge status={r.status} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
