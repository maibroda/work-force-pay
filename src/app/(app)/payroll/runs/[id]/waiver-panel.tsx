import { can } from "@/lib/auth/permissions";
import type { Ctx } from "@/lib/auth/context";
import { fmtDate } from "@/lib/dates";
import { koboToNumber, toKobo, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import { runStatusRank } from "@/lib/run-status";
import { CRITICAL_CATEGORIES, criticalLabel, followUpState, isMaterial, WAIVER_ITEM_CATEGORIES, waiverItemLabel } from "@/lib/payroll/reconciliation-waiver";
import { ActionButton } from "@/components/action-button";
import { Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { approveWaiverAction, raiseFindingAction, rejectWaiverAction, requestWaiverAction, resolveFindingAction, withdrawWaiverAction } from "@/app/actions/payroll";

type Run = { id: string; status: string; preparedByUserIds: string[]; submittedByUserId: string | null };
type Waiver = {
  id: string;
  status: string;
  requestedBy: string;
  requestedByUserId: string;
  reason: string;
  investigation: string | null;
  differenceTotal: { toFixed(n: number): string };
  unexplained: { toFixed(n: number): string };
  materialityThreshold: { toFixed(n: number): string };
  missingFigures: string[];
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  followUpDueOn: string | null;
  items: Array<{ id: string; category: string; amount: { toFixed(n: number): string }; note: string | null }>;
} | null;
type Finding = { id: string; category: string; description: string; amount: { toFixed(n: number): string } | null; status: string; raisedBy: string; raisedByUserId: string; raisedAt: Date; resolvedBy: string | null; resolvedAt: Date | null; resolution: string | null };
type Figures = { problems: string[]; structural: string[]; gap: Kobo; threshold: Kobo };

const money = (d: { toFixed(n: number): string }) => naira(koboToNumber(toKobo(d.toFixed(2))));
const ITEM_OPTIONS = WAIVER_ITEM_CATEGORIES.map((c) => ({ value: c.code, label: c.label }));

/**
 * The reconciliation waiver and the critical findings of a posted payroll. A waiver is an exception to the tie-out and never makes the payroll Reconciled: it is asked for with a
 * reason and the outstanding items and decided by a different person. A critical finding blocks the waiver and the tie-out until it is resolved. Shown only when it applies.
 */
export function WaiverPanel({ ctx, run, figures, waiver, findings, today }: { ctx: Ctx; run: Run; figures: Figures; waiver: Waiver; findings: Finding[]; today: string }) {
  const tied = runStatusRank(run.status) >= runStatusRank("RECONCILED");
  const open = findings.filter((f) => f.status === "OPEN");
  const mayWaive = can(ctx.role, "reconciliation.waiver");
  const mayRaise = can(ctx.role, "reconciliation.finding.raise");
  const mayAsk = mayWaive && !tied && !waiver && figures.problems.length > 0 && figures.structural.length === 0 && open.length === 0;
  if (!waiver && findings.length === 0 && !mayAsk && !mayRaise) return null;
  const independent = !!waiver && waiver.requestedByUserId !== ctx.userId && !run.preparedByUserIds.includes(ctx.userId) && run.submittedByUserId !== ctx.userId;
  const dueState = waiver?.status === "APPROVED" && waiver.followUpDueOn ? followUpState(waiver.followUpDueOn, today) : null;
  return (
    <Section
      title="Reconciliation waiver and critical findings"
      description="If the payslips, the ledger and the bank cannot agree yet, a waiver (asked for by one person, approved by another) lets the payroll move on. It never makes the payroll Reconciled. A critical finding blocks the waiver and the tie-out until it is resolved."
      actions={
        <span className="flex items-center gap-2">
          {open.length > 0 && <Badge tone="red">{open.length} open critical finding{open.length === 1 ? "" : "s"}</Badge>}
          {waiver?.status === "REQUESTED" && <Badge tone="amber">Waiver waiting for a decision</Badge>}
          {waiver?.status === "APPROVED" && <Badge tone={dueState === "OVERDUE" ? "red" : "amber"}>{dueState === "OVERDUE" ? "Waived: follow-up overdue" : "Reconciliation waived: follow-up open"}</Badge>}
        </span>
      }
    >
      {findings.length > 0 && (
        <Table>
          <THead>
            <TR>
              <TH>Critical finding</TH>
              <TH>What was found</TH>
              <TH>Raised</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {findings.map((f) => (
              <TR key={f.id}>
                <TD>
                  <Badge tone={f.status === "OPEN" ? "red" : "green"}>{f.status === "OPEN" ? "Open" : "Resolved"}</Badge> {criticalLabel(f.category)}
                </TD>
                <TD className="text-sm">
                  {f.description}
                  {f.amount ? ` (${money(f.amount)})` : ""}
                  {f.resolution ? <span className="block text-xs text-muted-foreground">Resolved by {f.resolvedBy}: {f.resolution}</span> : null}
                </TD>
                <TD className="text-xs">
                  {f.raisedBy}, {fmtDate(f.raisedAt)}
                </TD>
                <TD>
                  {f.status === "OPEN" && mayWaive && f.raisedByUserId !== ctx.userId && (
                    <ActionButton action={resolveFindingAction.bind(null, f.id)} reason reasonPlaceholder="What was checked, and why this is closed" variant="outline">
                      Resolve
                    </ActionButton>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {mayRaise && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer">Raise a critical finding</summary>
          <div className="mt-2">
            <SmartForm
              columns={3}
              submitLabel="Raise the finding"
              fields={[
                { name: "category", label: "Category", type: "select", required: true, options: CRITICAL_CATEGORIES.map((c) => ({ value: c.code, label: c.label })) },
                { name: "amount", label: "Amount involved, if known (N)", help: "Naira and kobo, for example 100000.55" },
                { name: "description", label: "What was found", type: "textarea", required: true, span: 3 },
              ]}
              action={raiseFindingAction.bind(null, run.id)}
            />
          </div>
        </details>
      )}

      {waiver && (
        <div className="mt-4 rounded border p-3 text-sm">
          <p>
            <b>{waiver.requestedBy}</b> asked for a waiver. Reason: {waiver.reason}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            The figures differ by {money(waiver.differenceTotal)} (material from {money(waiver.materialityThreshold)}); {money(waiver.unexplained)} is not explained by the items below.
            {waiver.missingFigures.length ? ` Not yet available: ${waiver.missingFigures.join(" and ")}.` : ""}
            {isMaterial(toKobo(waiver.differenceTotal.toFixed(2)), toKobo(waiver.materialityThreshold.toFixed(2))) ? " This is a material difference." : ""}
          </p>
          {waiver.investigation && <p className="mt-1">Investigation: {waiver.investigation}</p>}
          {waiver.items.length > 0 && (
            <ul className="mt-2 list-disc pl-5">
              {waiver.items.map((i) => (
                <li key={i.id}>
                  {waiverItemLabel(i.category)}: {money(i.amount)}
                  {i.note ? `, ${i.note}` : ""}
                </li>
              ))}
            </ul>
          )}
          {waiver.status === "APPROVED" && (
            <p className="mt-2">
              Approved by <b>{waiver.decidedBy}</b>
              {waiver.decidedAt ? ` on ${fmtDate(waiver.decidedAt)}` : ""}. The payroll is not Reconciled: the follow-up to tie it out for real is due by{" "}
              <b>{waiver.followUpDueOn ? fmtDate(new Date(`${waiver.followUpDueOn}T00:00:00Z`)) : "—"}</b>.
            </p>
          )}
          {waiver.status === "REQUESTED" && (
            <div className="mt-3 flex flex-wrap gap-2">
              {mayWaive && independent && open.length === 0 && (
                <ActionButton action={approveWaiverAction.bind(null, waiver.id)}>Approve the waiver</ActionButton>
              )}
              {mayWaive && waiver.requestedByUserId !== ctx.userId && (
                <ActionButton action={rejectWaiverAction.bind(null, waiver.id)} reason reasonPlaceholder="Why it is rejected" variant="outline">
                  Reject
                </ActionButton>
              )}
              {waiver.requestedByUserId === ctx.userId && (
                <ActionButton action={withdrawWaiverAction.bind(null, waiver.id)} variant="outline">
                  Withdraw the request
                </ActionButton>
              )}
            </div>
          )}
          {waiver.status === "REQUESTED" && mayWaive && !independent && waiver.requestedByUserId !== ctx.userId && (
            <p className="mt-2 text-xs text-muted-foreground">You prepared or submitted this payroll, so someone else has to approve its waiver.</p>
          )}
          {waiver.status === "REQUESTED" && waiver.requestedByUserId === ctx.userId && <p className="mt-2 text-xs text-muted-foreground">Someone else has to approve it: you asked for it.</p>}
        </div>
      )}

      {mayAsk && (
        <div className="mt-4">
          <h3 className="mb-1 text-sm font-medium">Ask for a waiver</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            The widest gap between the payslips, the ledger and the bank is {naira(koboToNumber(figures.gap))}. A difference of {naira(koboToNumber(figures.threshold))} or more is material: it has to be investigated, and
            every item described. List what explains it (at least one item unless only a figure is not available yet).
          </p>
          <SmartForm
            columns={3}
            submitLabel="Ask for the waiver"
            fields={[
              { name: "reason", label: "Why a waiver is needed", required: true, span: 3 },
              { name: "investigation", label: "What was checked and found (required for a material difference)", type: "textarea", span: 3 },
              { name: "item1Category", label: "Item 1: what", type: "select", options: ITEM_OPTIONS },
              { name: "item1Amount", label: "Item 1: amount (N)" },
              { name: "item1Note", label: "Item 1: note" },
              { name: "item2Category", label: "Item 2: what", type: "select", options: [{ value: "", label: "none" }, ...ITEM_OPTIONS] },
              { name: "item2Amount", label: "Item 2: amount (N)" },
              { name: "item2Note", label: "Item 2: note" },
              { name: "item3Category", label: "Item 3: what", type: "select", options: [{ value: "", label: "none" }, ...ITEM_OPTIONS] },
              { name: "item3Amount", label: "Item 3: amount (N)" },
              { name: "item3Note", label: "Item 3: note" },
            ]}
            action={requestWaiverAction.bind(null, run.id)}
          />
        </div>
      )}
      {!waiver && !tied && figures.structural.length > 0 && <p className="mt-3 text-sm text-amber-800">{figures.structural.join(" ")} This is damaged data to correct: it cannot be waived.</p>}
    </Section>
  );
}
