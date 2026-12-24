import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getRunDetail, listRecords } from "@/server/services/payroll";
import { payrollReviewRequired, reconciliationFor } from "@/server/services/payroll-controls";
import { reviewRecords } from "@/server/services/payroll-review-record";
import { statutoryStatus } from "@/server/services/statutory-verification";
import { attendanceWaiting } from "@/server/services/attendance-approval";
import { StatutoryNotice } from "@/components/statutory-notice";
import { ReconciliationPanel } from "./reconciliation-panel";
import { TieOutPanel } from "./tie-out-panel";
import { ExceptionPanel } from "./exception-panel";
import { WaiverPanel } from "./waiver-panel";
import { liveWaiverForRun } from "@/server/services/reconciliation-waiver";
import { findingsForRun } from "@/server/services/reconciliation-findings";
import { materialityThreshold, tieOutGap } from "@/lib/payroll/reconciliation-waiver";
import { liveExceptionForRun, soleOperatorEligibility } from "@/server/services/sole-operator";
import { paymentStateOfRun, tieOutFigures, tieOutPaymentProblem } from "@/server/services/payroll-tie-out";
import { twoStageApplies } from "@/server/services/prepayment-gate";
import { mayReviewOwnPayroll } from "@/server/services/payroll-staff";
import { PayslipDelivery } from "./payslip-delivery";
import { ClientApprovalPanel } from "./client-approval-panel";
import { SmartForm } from "@/components/smart-form";
import { compactNaira, naira, num } from "@/lib/money";
import { fmtDate } from "@/lib/dates";
import { FilterBar, FilterField, PageHeader, Section, Stat, StatGrid, Empty } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { Badge, RunStatusBadge, StatusBadge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR, TFoot } from "@/components/ui/table";
import {
  approveRunAction,
  createBatchesAction,
  explainIssueAction,
  setVariancePolicyAction,
  generateRemittancesAction,
  lockRunAction,
  overrideIssueAction,
  returnRunAction,
  reviewRunAction,
  runPayrollAction,
  submitRunAction,
  withdrawReviewAction,
} from "@/app/actions/payroll";
import { isRunFrom } from "@/lib/run-status";
import { isIssued, issuedSentence, sendBackProblem } from "@/lib/payroll/issue";
import { issuePayslipsAction } from "@/app/actions/payroll";

const CATS = [
  "POPULATION",
  "SALARY",
  "ATTENDANCE",
  "LOCATION",
  "BANK",
  "PENSION",
  "PAYE",
  "OVERTIME",
  "ARREARS",
  "DEDUCTIONS",
  "DUPLICATES",
  "VARIANCE",
];

export default async function RunPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await requirePage("payroll.view");
  const { id } = await params;
  const sp = await searchParams;
  const run = await getRunDetail(ctx, id);
  if (!run) notFound();
  const records = await listRecords(ctx, id, sp.q);
  const reviews = await reviewRecords(ctx, id);
  const statutory = await statutoryStatus(ctx, run.periodId);
  const recon = run.type === "REGULAR" ? await reconciliationFor(ctx, id) : null;
  const waitingDays = await attendanceWaiting(ctx.orgId, run.period.startDate, run.period.endDate); // zero unless the company requires attendance approval
  const controlPolicy = recon && can(ctx.role, "settings.manage") ? { policy: recon.policy, reconciliationRequired: recon.reconciliationRequired } : null;
  const posted = isRunFrom(run.status, "LOCKED");
  // payroll controls P6: where the two stages apply the bank figure shown is what is PROVED paid, and stage 1 has to be certified before payment
  const twoStage = posted ? await twoStageApplies(ctx.orgId, run) : false;
  const tieFigures = posted ? await tieOutFigures(ctx.orgId, id, undefined, { evidenced: twoStage }) : null;
  const payState = posted ? await paymentStateOfRun(ctx.orgId, id) : null;
  // where the two stages apply, the figures themselves already say which payments are not proved paid
  const awaitingPayment = posted && !twoStage ? await tieOutPaymentProblem(ctx.orgId, id) : null;
  const soleException = await liveExceptionForRun(ctx.orgId, id);
  const runWaiver = posted ? await liveWaiverForRun(ctx.orgId, id) : null;
  const runFindings = await findingsForRun(ctx.orgId, id);
  const soleEligibility = can(ctx.role, "payroll.exception.request") ? await soleOperatorEligibility(ctx.orgId, ctx.userId) : { eligible: false, problems: [] as string[] };
  const mine = run.preparedByUserIds.includes(ctx.userId) || run.submittedByUserId === ctx.userId;
  const preparedHere = run.preparedByUserIds.includes(ctx.userId);
  const reviewRequired = await payrollReviewRequired(ctx.orgId);
  // the preparer may review their own payroll only in a small company (the server checks this again)
  const mayReview = !preparedHere || (await mayReviewOwnPayroll(ctx.orgId, ctx.userId));
  const open = run.issues.filter((i) => !i.resolved && !i.overridden);
  const crit = open.filter((i) => i.severity === "CRITICAL");
  const warn = open.filter((i) => i.severity === "WARNING");
  const cat = sp.cat;
  const sev = sp.sev;
  const shown = run.issues.filter((i) => (!cat || i.category === cat) && (!sev || i.severity === sev));
  const periodOpen = !["APPROVED", "LOCKED", "PAID", "CLOSED"].includes(run.period.status);
  const isRegular = run.type === "REGULAR";
  const sum = (k: keyof (typeof records)[number]) => records.reduce((a, r) => a + num(r[k]), 0);
  return (
    <>
      <PageHeader
        title={`Payroll Control Centre — ${run.period.name}`}
        crumbs={[{ href: "/payroll/runs", label: "Payroll runs" }]}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={run.type} /> Run #{run.runNumber} <RunStatusBadge status={run.status} /> ·
            Period <StatusBadge status={run.period.status} /> · calculated {run.calculationCount}× · last by{" "}
            {run.calculatedBy ?? "—"}{" "}
            {run.calculatedAt ? `on ${run.calculatedAt.toLocaleString("en-GB")}` : ""} · PAYE rule{" "}
            <code className="text-xs">{run.taxRuleVersion}</code>
          </span>
        }
        actions={
          <>
            {isRegular && periodOpen && can(ctx.role, "payroll.run") && (
              <ActionButton action={runPayrollAction.bind(null, run.periodId)} variant="outline">
                Recalculate
              </ActionButton>
            )}
            {run.status === "CALCULATED" && can(ctx.role, "payroll.review") && mayReview && (
              <ActionButton
                action={reviewRunAction.bind(null, run.id)}
                reason
                reasonOptional={open.length === 0}
                reasonPlaceholder={open.length === 0 ? "Review note: what you checked (optional)" : `Required: why the ${open.length} open finding${open.length === 1 ? " remains" : "s remain"} open, and the actions or risks outstanding`}
                variant="outline"
              >
                Review payroll
              </ActionButton>
            )}
            {run.status === "REVIEWED" && can(ctx.role, "payroll.review") && (
              <ActionButton action={withdrawReviewAction.bind(null, run.id)} reason variant="outline">
                Withdraw review
              </ActionButton>
            )}
            {((run.status === "CALCULATED" && !reviewRequired) || run.status === "REVIEWED") && can(ctx.role, "payroll.run") && (
              <ActionButton action={submitRunAction.bind(null, run.id)}>Submit for approval</ActionButton>
            )}
            {run.status === "PENDING_APPROVAL" && can(ctx.role, "payroll.approve") && !mine && (
              <ActionButton
                action={approveRunAction.bind(null, run.id)}
                variant="success"
                reason={run.selfReviewed}
                reasonPlaceholder="What you examined (register, variances, net pay list)…"
              >
                {run.selfReviewed ? "Examine and approve payroll" : "Approve payroll"}
              </ActionButton>
            )}
            {["PENDING_APPROVAL", "APPROVED"].includes(run.status) && can(ctx.role, "payroll.approve") && !sendBackProblem(run) && (
              <ActionButton action={returnRunAction.bind(null, run.id)} reason variant="outline">
                Return for correction
              </ActionButton>
            )}
            {run.status === "APPROVED" && can(ctx.role, "payroll.lock") && (
              <ActionButton
                action={lockRunAction.bind(null, run.id)}
                confirm="Lock payroll? Operational edits stop."
                variant="destructive"
              >
                Lock payroll
              </ActionButton>
            )}
            {isRunFrom(run.status, "APPROVED") && !isIssued(run) && can(ctx.role, "payroll.issue") && (
              <ActionButton action={issuePayslipsAction.bind(null, run.id)} confirm="Issue the payslips? Employees and the client will be able to see them. This cannot be undone." variant="success">
                Issue payslips
              </ActionButton>
            )}
            {run.status === "LOCKED" && can(ctx.role, "payment.manage") && (
              <>
                <ActionButton action={createBatchesAction.bind(null, run.id)}>
                  Create payment batches
                </ActionButton>
                <ActionButton action={generateRemittancesAction.bind(null, run.id)} variant="outline">
                  Generate remittances
                </ActionButton>
                <Link className="rounded border px-3 py-1.5 text-sm hover:bg-accent" href={`/payments/bank-file/${run.id}`}>
                  Bank payment file
                </Link>
              </>
            )}
          </>
        }
      />
      <StatutoryNotice status={statutory} />
      {waitingDays.count > 0 && ["CALCULATED", "PENDING_APPROVAL", "APPROVED"].includes(run.status) && (
        <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
          <b>Payroll blocked: unapproved attendance.</b> {waitingDays.count} attendance {waitingDays.count === 1 ? "day is" : "days are"} waiting for approval ({waitingDays.sites.map((s) => `${s.beatName}: ${s.count}`).join("; ")}). The figures below already
          count {waitingDays.count === 1 ? "it" : "them"}, but this payroll cannot be submitted, approved or locked until Operations approve {waitingDays.count === 1 ? "it" : "them"}; there is no override.
          {can(ctx.role, "attendance.approve") && (
            <>
              {" "}
              <Link className="underline" href="/operations/attendance-approval">
                Open attendance approval
              </Link>
            </>
          )}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Prepared by {run.calculatedBy ?? "—"}
        {run.reviewedBy ? ` · reviewed by ${run.reviewedBy}${run.reviewedAt ? ` on ${fmtDate(run.reviewedAt)}` : ""}${run.selfReviewed ? " (the preparer reviewed their own payroll, which this small company is allowed to do; someone else must approve it)" : ""}` : ""}
        {run.submittedBy ? ` · submitted by ${run.submittedBy} on ${fmtDate(run.submittedAt)}` : ""}
        {run.approvedBy ? ` · approved by ${run.approvedBy}${run.approvedAt ? ` on ${fmtDate(run.approvedAt)}` : ""}` : ""}
        {run.status === "PENDING_APPROVAL" && mine ? " · you prepared or submitted this payroll, so someone else has to approve it" : ""}
        {run.selfApprovedException ? " · approved by the person who prepared it under the sole-operator exception: an independent review must follow" : ""}
        {run.status === "CALCULATED" && reviewRequired ? " · this company requires the payroll to be reviewed before it is submitted (by someone other than the preparer, unless the company is small enough for the preparer to do it)" : ""}
      </p>
      <StatGrid cols={6}>
        <Stat
          label="Critical errors"
          value={crit.length}
          tone={crit.length ? "red" : "green"}
          sub={crit.length ? "Approval blocked" : "Clear"}
        />
        <Stat label="Warnings" value={warn.length} tone={warn.length ? "amber" : "green"} />
        <Stat label="Employees" value={run.employeeCount} />
        <Stat label="Gross payroll" value={compactNaira(run.totalGross)} sub={naira(run.totalGross)} />
        <Stat label="Net payroll" value={compactNaira(run.totalNet)} sub={naira(run.totalNet)} />
        <Stat label="PAYE" value={compactNaira(run.totalPaye)} />
        <Stat label="Employee pension" value={compactNaira(run.totalEmployeePension)} />
        <Stat label="Employer pension" value={compactNaira(run.totalEmployerPension)} />
        <Stat label="Overtime" value={compactNaira(run.totalOvertime)} />
        <Stat label="Arrears" value={compactNaira(run.totalArrears)} />
        <Stat label="Client billing" value={compactNaira(run.totalClientBilling)} />
        <Stat label="Management share" value={compactNaira(run.totalManagementShare)} />
        <Stat
          label="Employer add-on costs"
          value={compactNaira(run.totalEmployerAddOns)}
          sub="ITF, NSITF, insurance, …"
        />
      </StatGrid>

      {num(run.totalEmployerAddOns) > 0 && (
        <Section
          title="Employer add-on costs"
          description="Guarding / outsourcing costs beyond employer pension (see Settings → Employer Cost Rules). Zero for back-office pay."
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {(
              [
                { label: "ITF", value: run.totalItf },
                { label: "NSITF-ECA", value: run.totalNsitf },
                { label: "NHF / Medical", value: run.totalNhfMedical },
                { label: "Insurance", value: run.totalInsurance },
                { label: "Uniform & Kits", value: run.totalUniformKits },
                { label: "Recruitment/Training", value: run.totalRecruitmentTraining },
                { label: "Leave Reliever", value: run.totalLeaveReliever },
                { label: "Outsourcing Leave Allow.", value: run.totalOutsourcingLeaveAllowance },
              ] as const
            ).map(({ label, value }) => (
              <div key={label} className="rounded-md border p-2 text-center">
                <p className="text-[11px] text-muted-foreground">{label}</p>
                <p className="text-sm font-semibold">{naira(value)}</p>
              </div>
            ))}
          </div>
        </Section>
      )}

      {reviews.length > 0 && (
        <Section title="Review record" description="Every review of this payroll, oldest first. A record is never changed or removed." flush>
          <Table>
            <THead>
              <TR>
                <TH>When</TH>
                <TH>Outcome</TH>
                <TH>By</TH>
                <TH>Note</TH>
                <TH>Findings still open</TH>
              </TR>
            </THead>
            <TBody>
              {reviews.map((r) => {
                const open = Array.isArray(r.findings) ? r.findings.length : 0;
                return (
                  <TR key={r.id}>
                    <TD>{r.createdAt.toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })}</TD>
                    <TD>{r.outcome === "PASSED" ? "Passed" : "Returned"}</TD>
                    <TD>
                      {r.reviewer}
                      {r.selfReview ? " (reviewed their own payroll: not independent review)" : ""}
                    </TD>
                    <TD className="max-w-md whitespace-pre-wrap text-xs">{r.comments || "—"}</TD>
                    <TD>{open === 0 ? "None" : open}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Section>
      )}
      {recon && <ReconciliationPanel ctx={ctx} view={recon} />}
      <ExceptionPanel ctx={ctx} run={run} exception={soleException} eligible={soleEligibility.eligible} problems={soleEligibility.problems} today={new Date().toISOString().slice(0, 10)} />
      {run.status === "ARCHIVED" && (
        <p className="mb-3 rounded border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900">
          Archived by <b>{run.archivedBy}</b>
          {run.archivedAt ? ` on ${run.archivedAt.toLocaleString("en-GB")}` : ""}, when the accounting period it ended in was closed. It is read-only, and nothing in it has been deleted. To change it, someone authorised has to reopen
          that accounting period, with a reason: it then goes back to the status it had. A correction after that is a separate payroll run, never an edit of this one.
        </p>
      )}
      {tieFigures && payState && <TieOutPanel ctx={ctx} run={run} figures={tieFigures} paymentState={payState} twoStage={twoStage} awaitingPayment={awaitingPayment} />}
      {tieFigures && (
        <WaiverPanel
          ctx={ctx}
          run={run}
          figures={{ problems: tieFigures.problems, structural: tieFigures.structural, gap: tieOutGap(tieFigures), threshold: materialityThreshold(tieFigures.payslips) }}
          waiver={runWaiver}
          findings={runFindings}
          today={new Date().toISOString().slice(0, 10)}
        />
      )}
      {run.type === "REGULAR" && <ClientApprovalPanel ctx={ctx} runId={run.id} />}
      {isRunFrom(run.status, "APPROVED") && (
        <p className={`rounded border px-3 py-2 text-sm ${isIssued(run) ? "" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
          {isIssued(run) ? issuedSentence(run) : `Approved, not yet issued. Employees and the client cannot see the payslips yet.${can(ctx.role, "payroll.issue") ? "" : " A payroll officer issues them."}`}
        </p>
      )}
      {isRunFrom(run.status, "APPROVED") && isIssued(run) && can(ctx.role, "payslip.distribute") && <PayslipDelivery ctx={ctx} runId={run.id} />}

      <Section
        title="Validation categories"
        description="Click a category to filter. CRITICAL issues must be resolved (recalculate) or overridden by Finance with a documented reason before approval."
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {CATS.map((c) => {
            const list = open.filter((i) => i.category === c);
            const cc = list.filter((i) => i.severity === "CRITICAL").length;
            const ww = list.filter((i) => i.severity === "WARNING").length;
            return (
              <Link
                key={c}
                href={`?cat=${c}`}
                className={`rounded-md border p-2 text-xs hover:bg-accent ${cat === c ? "ring-2 ring-ring" : ""} ${cc ? "border-red-300 bg-red-50" : ww ? "border-amber-200 bg-amber-50" : ""}`}
              >
                <p className="font-semibold">{c}</p>
                <p>
                  {cc ? (
                    <span className="text-red-700">{cc} critical</span>
                  ) : ww ? (
                    <span className="text-amber-700">{ww} warning</span>
                  ) : (
                    <span className="text-emerald-700">✓ OK</span>
                  )}
                </p>
              </Link>
            );
          })}
        </div>
      </Section>

      <Section
        title={`Validation results${cat ? ` — ${cat}` : ""}`}
        actions={
          <span className="flex gap-2 text-xs">
            <Link className="underline" href="?sev=CRITICAL">
              Critical
            </Link>
            <Link className="underline" href="?sev=WARNING">
              Warnings
            </Link>
            <Link className="underline" href="?">
              All
            </Link>
            <Link className="underline" href={`/reports/beat-reconciliation?runId=${run.id}`}>
              Beat reconciliation →
            </Link>
          </span>
        }
        flush
      >
        <Table>
          <THead>
            <TR>
              <TH>Severity</TH>
              <TH>Category</TH>
              <TH>Message</TH>
              <TH>Status</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {shown.map((i) => (
              <TR key={i.id} className={i.severity === "CRITICAL" && !i.overridden ? "bg-red-50/60" : ""}>
                <TD>
                  <StatusBadge status={i.severity} />
                </TD>
                <TD className="text-xs">{i.category}</TD>
                <TD className="whitespace-normal text-xs">
                  {i.message}
                  {i.employee && (
                    <>
                      {" "}
                      ·{" "}
                      <Link className="text-primary underline" href={`/employees/${i.employee.id}`}>
                        open
                      </Link>
                    </>
                  )}
                  {i.category === "LOCATION" && i.severity === "CRITICAL" && (
                    <>
                      {" "}
                      ·{" "}
                      <Link className="text-primary underline" href="/operations/work-register?exceptions=1">
                        resolve in work register
                      </Link>
                    </>
                  )}
                </TD>
                <TD className="text-xs">
                  {i.overridden ? (
                    <span title={i.overrideReason ?? ""}>
                      <Badge tone="violet">Overridden</Badge> by {i.overriddenBy}
                    </span>
                  ) : i.requiresExplanation ? (
                    i.explanation ? (
                      <span title={i.explanation}>
                        <Badge tone="green">Explained</Badge> by {i.explainedBy}: {i.explanation}
                      </span>
                    ) : (
                      <Badge tone="amber">Explanation needed</Badge>
                    )
                  ) : i.resolved ? (
                    <Badge tone="green">Resolved</Badge>
                  ) : (
                    <Badge>Open</Badge>
                  )}
                </TD>
                <TD>
                  {i.requiresExplanation && !i.explanation && run.status === "CALCULATED" && can(ctx.role, "payroll.run") && (
                    <ActionButton
                      action={explainIssueAction.bind(null, i.id)}
                      reason
                      reasonPlaceholder="Why did this change? (min 10 chars)"
                      variant="outline"
                    >
                      Explain
                    </ActionButton>
                  )}
                  {i.severity === "CRITICAL" &&
                    !i.overridden &&
                    can(ctx.role, "payroll.override") &&
                    !run.preparedByUserIds.includes(ctx.userId) &&
                    ["CALCULATED", "PENDING_APPROVAL"].includes(run.status) && (
                      <ActionButton
                        action={overrideIssueAction.bind(null, i.id)}
                        reason
                        reasonPlaceholder="Documented reason (min 10 chars)"
                        variant="outline"
                      >
                        Finance override
                      </ActionButton>
                    )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {!shown.length && <Empty>No validation results.</Empty>}
      </Section>

      <FilterBar>
        <FilterField label="Find employee">
          <Input name="q" defaultValue={sp.q} placeholder="EMP-000025" />
        </FilterField>
      </FilterBar>
      <Section
        title="Payroll records"
        description="Locations = distinct location ranges worked in the period (from the work register)."
        flush
      >
        <Table>
          <THead>
            <TR>
              <TH>Emp. No.</TH>
              <TH>Name</TH>
              <TH>Category</TH>
              <TH className="text-right">Days</TH>
              <TH>Locations</TH>
              <TH className="text-right">Earned gross</TH>
              <TH className="text-right">OT</TH>
              <TH className="text-right">Arrears/other</TH>
              <TH className="text-right">PAYE</TH>
              <TH className="text-right">Pension (EE)</TH>
              <TH className="text-right">Deductions</TH>
              <TH className="text-right">Net pay</TH>
              <TH className="text-right">Pension (ER)</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {records.map((r) => {
              const locs = r.locations as Array<{ beatName: string }>;
              return (
                <TR key={r.id}>
                  <TD className="font-mono text-xs">{r.employeeNumber}</TD>
                  <TD>
                    {r.employeeName}
                    {r.hasOverride && (
                      <Badge tone="violet" className="ml-1">
                        Override
                      </Badge>
                    )}
                  </TD>
                  <TD className="text-xs">{r.categoryName}</TD>
                  <TD className="text-right">
                    {num(r.daysWorked)}/{r.basisDays}
                  </TD>
                  <TD className="text-xs">
                    {locs.length > 1 ? (
                      <Badge tone="blue">{locs.length} ranges</Badge>
                    ) : (
                      (locs[0]?.beatName ?? "—")
                    )}
                  </TD>
                  <TD className="text-right">{naira(r.earnedGross)}</TD>
                  <TD className="text-right">{num(r.overtimeAmount) ? naira(r.overtimeAmount) : ""}</TD>
                  <TD className="text-right">
                    {num(r.arrearsAmount) + num(r.otherEarnings)
                      ? naira(num(r.arrearsAmount) + num(r.otherEarnings))
                      : ""}
                  </TD>
                  <TD className="text-right">{naira(r.paye)}</TD>
                  <TD className="text-right">{naira(r.employeePension)}</TD>
                  <TD className="text-right">{num(r.otherDeductions) ? naira(r.otherDeductions) : ""}</TD>
                  <TD className="text-right font-semibold">{naira(r.netPay)}</TD>
                  <TD className="text-right">{naira(r.employerPension)}</TD>
                  <TD>
                    <Link className="text-xs text-primary underline" href={`/payslips/${r.id}`}>
                      Payslip
                    </Link>
                  </TD>
                </TR>
              );
            })}
          </TBody>
          <TFoot>
            <TR>
              <TD colSpan={5}>Totals ({records.length})</TD>
              <TD className="text-right">{naira(sum("earnedGross"))}</TD>
              <TD className="text-right">{naira(sum("overtimeAmount"))}</TD>
              <TD className="text-right">{naira(sum("arrearsAmount") + sum("otherEarnings"))}</TD>
              <TD className="text-right">{naira(sum("paye"))}</TD>
              <TD className="text-right">{naira(sum("employeePension"))}</TD>
              <TD className="text-right">{naira(sum("otherDeductions"))}</TD>
              <TD className="text-right">{naira(sum("netPay"))}</TD>
              <TD className="text-right">{naira(sum("employerPension"))}</TD>
              <TD />
            </TR>
          </TFoot>
        </Table>
      </Section>
      {controlPolicy && (
        <Section
          title="Payroll control settings"
          description="Findings beyond these limits against the previous payroll need a written explanation before submission. Applies to the whole organisation."
        >
          <SmartForm
            columns={3}
            submitLabel="Save settings"
            action={setVariancePolicyAction}
            fields={[
              { name: "headcountPct", label: "Headcount change (%)", type: "number", required: true, min: 0, defaultValue: controlPolicy.policy.headcountPct },
              { name: "totalPct", label: "Total net pay change (%)", type: "number", required: true, min: 0, defaultValue: controlPolicy.policy.totalPct },
              { name: "employeePct", label: "One person's net pay change (%)", type: "number", required: true, min: 0, defaultValue: controlPolicy.policy.employeePct },
              { name: "minAmount", label: "…and at least (₦)", type: "number", required: true, min: 0, defaultValue: controlPolicy.policy.minAmount },
              { name: "reconciliationRequired", label: "Reconciliation sign-off required before submission", type: "checkbox", defaultValue: controlPolicy.reconciliationRequired },
            ]}
          />
        </Section>
      )}
      <p className="text-xs text-muted-foreground">
        Period {fmtDate(run.period.startDate)} – {fmtDate(run.period.endDate)}. Approved by{" "}
        {run.period.approvedBy ?? "—"}; locked by {run.period.lockedBy ?? "—"}.
      </p>
    </>
  );
}
