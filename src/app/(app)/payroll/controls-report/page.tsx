import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { controlsReport } from "@/server/services/payroll-controls-report";
import { REPORT_DAYS, reportDays, type AttentionLevel } from "@/lib/payroll/controls-report";
import { fmtDate } from "@/lib/dates";
import { PageHeader, Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { RunStatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const LEVEL_STYLE: Record<AttentionLevel, string> = {
  RED: "border-red-300 bg-red-50 text-red-900",
  AMBER: "border-amber-300 bg-amber-50 text-amber-900",
  INFO: "border-slate-300 bg-slate-50 text-slate-900",
};
const LEVEL_WORD: Record<AttentionLevel, string> = { RED: "Act now", AMBER: "Look at", INFO: "For information" };
const ROLE_WORD = (r: string) => r.replace(/_/g, " ").toLowerCase();
const REVIEW_TONE: Record<string, "red" | "amber" | "green"> = { OVERDUE: "red", OUTSTANDING: "amber", COMPLETED: "green" };

/**
 * The owner's payroll controls report: who can run payroll, the Tenant Owner, sole-operator approvals and their independent reviews, reconciliation waivers, critical findings and
 * posted payrolls that are neither reconciled nor waived. Read-only. For the Company Administrator (the Tenant Owner is always one) and the auditor.
 */
export default async function ControlsReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("payroll.controls.report");
  const sp = await searchParams;
  const days = reportDays(sp.days);
  const r = await controlsReport(ctx, days);
  return (
    <>
      <PageHeader
        title="Payroll controls report"
        description={`Who can run payroll, and how the controls over it have been used. Changes are shown for the last ${days} days (from ${fmtDate(r.since)}). Read-only: nothing here changes anything.`}
        crumbs={[{ href: "/payroll/runs", label: "Payroll runs" }]}
      />
      <p className="no-print mb-3 flex flex-wrap items-center gap-2 text-sm">
        Download this report for the period shown:
        <a className="rounded border px-3 py-1 hover:bg-muted" href={`/api/payroll/controls-report?format=pdf&days=${days}`}>
          PDF
        </a>
        <a className="rounded border px-3 py-1 hover:bg-muted" href={`/api/payroll/controls-report?format=xlsx&days=${days}`}>
          Excel
        </a>
        <span className="text-xs text-muted-foreground">Each download is recorded with your name, the time, the format and the period.</span>
      </p>
      <nav aria-label="Period of the report" className="no-print mb-3 flex flex-wrap gap-2 text-sm">
        {REPORT_DAYS.map((d) => (
          <Link
            key={d}
            href={`/payroll/controls-report?days=${d}`}
            aria-current={d === days ? "true" : undefined}
            className={d === days ? "rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground" : "rounded-full border px-3 py-1 text-muted-foreground hover:text-foreground"}
          >
            Last {d} days
          </Link>
        ))}
      </nav>

      <Section title="What needs the owner's attention" description="Worked out now from the records below.">
        {r.attention.length === 0 ? (
          <p className="text-sm">Nothing. The owner is in place, nothing is overdue or open, and every posted payroll is reconciled or waived.</p>
        ) : (
          <ul className="space-y-2">
            {r.attention.map((a, i) => (
              <li key={i} className={`rounded border px-3 py-2 text-sm ${LEVEL_STYLE[a.level]}`}>
                <b>{LEVEL_WORD[a.level]}:</b> {a.text}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="The Tenant Owner and who can run payroll" description="People who can run, review, approve, lock or pay a payroll through their role, counted live. The platform administrator and external people (for example an outsourced accountant) are listed but never counted. A company with two or fewer counted people is small: they may review their own payroll, and approval stays with someone else.">
        <p className="mb-2 text-sm">
          Tenant Owner:{" "}
          {r.owner.current ? (
            <>
              <b>{r.owner.current.name}</b> since {fmtDate(r.owner.current.since)} (named by {r.owner.current.designatedBy}){" "}
              <Badge tone={r.owner.status === "OK" ? "green" : "red"}>{r.owner.status === "OK" ? "In place" : "Needs reassigning"}</Badge>
            </>
          ) : (
            <Badge tone="amber">None designated</Badge>
          )}
        </p>
        <p className="mb-2 text-sm">
          Payroll review is <b>{r.staff.reviewRequired ? "required" : "not required"}</b> for this company. {r.staff.count} {r.staff.count === 1 ? "person" : "people"} can run payroll
          {r.staff.smallCompany ? ": a small company." : "."}
        </p>
        {r.staff.people.length > 0 && (
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Role</TH>
                <TH>Counted</TH>
                <TH>Can</TH>
                <TH className="text-right">In this period</TH>
              </TR>
            </THead>
            <TBody>
              {r.staff.people.map((p) => (
                <TR key={p.id}>
                  <TD>{p.name}</TD>
                  <TD>{ROLE_WORD(p.role)}</TD>
                  <TD>{p.counted ? "Yes" : <span title={p.reason ?? ""}>No: {p.role === "SUPER_ADMIN" ? "platform administrator" : "external"}</span>}</TD>
                  <TD>{p.responsibilities.join(", ")}</TD>
                  <TD className="text-right">
                    calculated {p.calculated}, reviewed {p.reviewed}, approved {p.approved}, reconciled {p.tiedOut}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <h3 className="mb-1 mt-4 text-sm font-medium">Changes to who can run payroll</h3>
        {r.staffChanges.length === 0 ? (
          <p className="text-sm text-muted-foreground">None in this period.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>When</TH>
                <TH>By</TH>
                <TH>What happened</TH>
                <TH className="text-right">People who could run payroll</TH>
              </TR>
            </THead>
            <TBody>
              {r.staffChanges.map((c, i) => (
                <TR key={i}>
                  <TD>{fmtDate(c.when)}</TD>
                  <TD>{c.by}</TD>
                  <TD>{c.cause || "—"}</TD>
                  <TD className="text-right">
                    {c.before.count} → {c.after.count}
                    {c.before.eligible !== c.after.eligible ? (c.after.eligible ? " (became a small company)" : " (stopped being a small company)") : ""}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {r.owner.history.length > 1 && (
          <>
            <h3 className="mb-1 mt-4 text-sm font-medium">Who has held ownership</h3>
            <ul className="list-disc pl-5 text-sm">
              {r.owner.history.map((h, i) => (
                <li key={i}>
                  {h.name}: from {fmtDate(h.designatedAt)}
                  {h.endedAt ? ` to ${fmtDate(h.endedAt)}${h.endKind ? ` (${h.endKind.toLowerCase()})` : ""}${h.endReason ? `: ${h.endReason}` : ""}` : " (current)"}
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>

      <Section
        title="Two-person approvals"
        description="In a company with two payroll people the preparer may review their own payroll and the second person approves it after examining the evidence. That is a compensating control, not independent review, and it is listed here so it is never mistaken for one."
        actions={r.twoPerson.count > 0 ? <Badge tone="blue">{r.twoPerson.count} in this period</Badge> : undefined}
      >
        {r.twoPerson.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payroll was approved on this route in this period.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Payroll</TH>
                <TH>Prepared and reviewed by</TH>
                <TH>Approved by</TH>
                <TH>On</TH>
                <TH>What the approver examined</TH>
              </TR>
            </THead>
            <TBody>
              {r.twoPerson.items.map((t) => (
                <TR key={t.runId}>
                  <TD>
                    <Link className="text-primary hover:underline" href={`/payroll/runs/${t.runId}`}>
                      {t.label}
                    </Link>
                  </TD>
                  <TD>{t.preparedBy ?? "—"}</TD>
                  <TD>{t.approvedBy}</TD>
                  <TD>{fmtDate(t.approvedAt)}</TD>
                  <TD className="max-w-md whitespace-pre-wrap text-xs">{t.examination || "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {r.twoPerson.count > r.twoPerson.items.length && <p className="mt-2 text-xs text-muted-foreground">Showing the latest {r.twoPerson.items.length} of {r.twoPerson.count}. A download carries more.</p>}
      </Section>

      <Section
        title="Sole-operator approvals"
        description="Where only one person can run payroll, the owner may approve ONE payroll for that person's own work, and an independent review has to follow within five working days."
        actions={
          <span className="flex gap-2">
            {r.exceptions.overdue > 0 && <Badge tone="red">{r.exceptions.overdue} overdue</Badge>}
            {r.exceptions.withConcerns > 0 && <Badge tone="red">{r.exceptions.withConcerns} with concerns</Badge>}
          </span>
        }
      >
        {r.exceptions.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">None asked for in this period, and none waiting for review.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Payroll</TH>
                <TH>Asked for by</TH>
                <TH>On</TH>
                <TH>Exception</TH>
                <TH>Independent review</TH>
              </TR>
            </THead>
            <TBody>
              {r.exceptions.items.map((e) => (
                <TR key={e.id}>
                  <TD>
                    <Link className="text-primary hover:underline" href={`/payroll/runs/${e.runId}`}>
                      {e.label}
                    </Link>
                  </TD>
                  <TD>{e.requestedBy}</TD>
                  <TD>{fmtDate(e.requestedAt)}</TD>
                  <TD>{e.status === "USED" ? "Used for the approval" : e.status === "REVOKED" ? `Ended${e.revokeReason ? `: ${e.revokeReason}` : ""}` : "Granted, not yet used"}</TD>
                  <TD>
                    {e.review ? (
                      <>
                        <Badge tone={REVIEW_TONE[e.review] ?? "amber"}>{e.review === "COMPLETED" ? "Done" : e.review === "OVERDUE" ? "Overdue" : "Waiting"}</Badge>{" "}
                        {e.review === "COMPLETED" ? `by ${e.reviewedBy}: ${e.outcome === "CONCERNS" ? "concerns recorded" : "confirmed"}` : e.reviewDueOn ? `due ${e.reviewDueOn}` : ""}
                      </>
                    ) : (
                      "—"
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Section>

      <Section
        title="Reconciliation waivers and critical findings"
        description="A waiver lets a payroll move on while the payslips, the ledger and the bank cannot yet agree; it never makes the payroll Reconciled. A critical finding blocks the waiver, the tie-out and the close of the period until it is resolved."
        actions={
          <span className="flex gap-2">
            {r.findings.open > 0 && <Badge tone="red">{r.findings.open} open finding{r.findings.open === 1 ? "" : "s"}</Badge>}
            {r.waivers.followUpsOverdue > 0 && <Badge tone="red">{r.waivers.followUpsOverdue} follow-up overdue</Badge>}
          </span>
        }
      >
        <p className="mb-2 text-sm">
          {r.waivers.followUpsOpen} waiver follow-up{r.waivers.followUpsOpen === 1 ? "" : "s"} open · {r.waivers.requested.length} waiver{r.waivers.requested.length === 1 ? "" : "s"} asked for in this period · {r.findings.raisedInWindow}{" "}
          critical finding{r.findings.raisedInWindow === 1 ? "" : "s"} raised and {r.findings.resolvedInWindow} resolved in this period.
        </p>
        {r.waivers.requested.length > 0 && (
          <Table>
            <THead>
              <TR>
                <TH>Payroll</TH>
                <TH>Asked for by</TH>
                <TH>On</TH>
                <TH>Status</TH>
                <TH>Decided by</TH>
                <TH>Follow-up</TH>
              </TR>
            </THead>
            <TBody>
              {r.waivers.requested.map((w) => (
                <TR key={w.id}>
                  <TD>
                    <Link className="text-primary hover:underline" href={`/payroll/runs/${w.runId}`}>
                      {w.label}
                    </Link>
                  </TD>
                  <TD>{w.requestedBy}</TD>
                  <TD>{fmtDate(w.requestedAt)}</TD>
                  <TD>{w.status.toLowerCase()}</TD>
                  <TD>{w.decidedBy ?? "—"}</TD>
                  <TD>{w.followUpStatus === "OPEN" ? `open, due ${w.followUpDueOn ?? "—"}` : w.followUpStatus === "DONE" ? "done: tied out" : "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {r.findings.items.length > 0 && (
          <Table>
            <THead>
              <TR>
                <TH>Critical finding</TH>
                <TH>Payroll</TH>
                <TH>Raised</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {r.findings.items.map((f) => (
                <TR key={f.id}>
                  <TD>
                    {f.category}
                    <span className="block text-xs text-muted-foreground">{f.description}</span>
                  </TD>
                  <TD>
                    <Link className="text-primary hover:underline" href={`/payroll/runs/${f.runId}`}>
                      {f.label}
                    </Link>
                  </TD>
                  <TD>
                    {f.raisedBy}, {fmtDate(f.raisedAt)}
                  </TD>
                  <TD>
                    <Badge tone={f.status === "OPEN" ? "red" : "green"}>{f.status === "OPEN" ? "Open" : "Resolved"}</Badge>
                    {f.resolution ? <span className="block text-xs text-muted-foreground">{f.resolvedBy}: {f.resolution}</span> : null}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Section>

      <Section
        title="Posted payrolls"
        description="Every posted payroll should end up reconciled (payslips, ledger and bank agree to the kobo) or covered by a waiver approved by a second person."
      >
        <p className="mb-2 text-sm">
          {r.posted.reconciled} reconciled · {r.posted.archived} archived · {r.posted.waived} waived (not reconciled) · <b>{r.posted.unsettled} neither</b>
        </p>
        {r.posted.items.length > 0 && (
          <Table>
            <THead>
              <TR>
                <TH>Payroll</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {r.posted.items.map((p) => (
                <TR key={p.runId}>
                  <TD>
                    <Link className="text-primary hover:underline" href={`/payroll/runs/${p.runId}`}>
                      {p.label}
                    </Link>
                  </TD>
                  <TD>
                    <RunStatusBadge status={p.status} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Section>
    </>
  );
}
