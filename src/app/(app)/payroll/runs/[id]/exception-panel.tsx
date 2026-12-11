import { can } from "@/lib/auth/permissions";
import type { Ctx } from "@/lib/auth/context";
import { fmtDate } from "@/lib/dates";
import { reviewState } from "@/lib/payroll/sole-operator";
import { ActionButton } from "@/components/action-button";
import { Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { cancelExceptionAction, completeExceptionReviewAction, requestExceptionAction } from "@/app/actions/payroll";

type Run = { id: string; status: string; selfApprovedException: boolean; preparedByUserIds: string[]; submittedByUserId: string | null; approvedByUserId: string | null };
type Exception = {
  id: string;
  status: string;
  requestedBy: string;
  requestedByUserId: string;
  reason: string;
  reviewStatus: string | null;
  reviewDueOn: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewOutcome: string | null;
  reviewNotes: string | null;
} | null;

const OPEN = ["CALCULATED", "REVIEWED", "PENDING_APPROVAL"];

/**
 * The sole-operator exception on a payroll: ask for it (only the Tenant Owner of a company with one payroll user), see that it is granted, cancel it, and, once the payroll was
 * approved under it, the independent review that must follow within five working days. Shown only when it applies to this user or this payroll.
 */
export function ExceptionPanel({ ctx, run, exception, eligible, problems, today }: { ctx: Ctx; run: Run; exception: Exception; eligible: boolean; problems: string[]; today: string }) {
  const used = exception?.status === "USED";
  const active = exception?.status === "ACTIVE";
  const mayAsk = can(ctx.role, "payroll.exception.request") && OPEN.includes(run.status) && !exception;
  if (!used && !active && !run.selfApprovedException && !(mayAsk && eligible)) return null;
  const involved = !!exception && (exception.requestedByUserId === ctx.userId || run.preparedByUserIds.includes(ctx.userId) || run.submittedByUserId === ctx.userId || run.approvedByUserId === ctx.userId);
  const state = used && exception?.reviewDueOn ? reviewState(exception.reviewDueOn, exception.reviewStatus === "COMPLETED", today) : null;
  return (
    <Section
      title="Sole-operator exception"
      description="This company has one person who can run payroll, so its Tenant Owner may be given authority to approve this one payroll, with an independent review to follow within five working days."
      actions={
        used ? (
          <Badge tone={state === "OVERDUE" ? "red" : state === "COMPLETED" ? "green" : "amber"}>
            {state === "COMPLETED" ? "Independent review done" : state === "OVERDUE" ? "Independent review overdue" : "Independent review outstanding"}
          </Badge>
        ) : active ? (
          <Badge tone="blue">Granted, not yet used</Badge>
        ) : null
      }
    >
      {active && exception && (
        <>
          <p className="text-sm">
            <b>{exception.requestedBy}</b> has authority to approve this payroll only, as it stands now. Reason given: {exception.reason}
          </p>
          {exception.requestedByUserId === ctx.userId && (
            <div className="mt-3">
              <ActionButton action={cancelExceptionAction.bind(null, exception.id)} reason reasonPlaceholder="Why you are giving it up" variant="outline">
                Cancel the exception
              </ActionButton>
            </div>
          )}
        </>
      )}
      {used && exception && (
        <>
          <p className="text-sm">
            Approved by <b>{exception.requestedBy}</b>, who prepared it, under this exception. Reason given: {exception.reason}
          </p>
          <p className="mt-1 text-sm">
            The independent review is due by <b>{exception.reviewDueOn ? fmtDate(new Date(`${exception.reviewDueOn}T00:00:00Z`)) : "—"}</b>.
            {exception.reviewStatus === "COMPLETED" ? ` Done by ${exception.reviewedBy}${exception.reviewedAt ? ` on ${fmtDate(exception.reviewedAt)}` : ""}: ${exception.reviewOutcome === "CONCERNS" ? "concerns recorded" : "confirmed"}. ${exception.reviewNotes ?? ""}` : ""}
          </p>
          {exception.reviewStatus === "OUTSTANDING" && can(ctx.role, "payroll.review") && !involved && (
            <div className="mt-3">
              <SmartForm
                columns={3}
                submitLabel="Record the independent review"
                fields={[
                  { name: "outcome", label: "Outcome", type: "select", required: true, options: [{ value: "CONFIRMED", label: "Confirmed: nothing to query" }, { value: "CONCERNS", label: "Concerns found" }] },
                  { name: "notes", label: "What you checked and found", required: true, span: 2 },
                ]}
                action={completeExceptionReviewAction.bind(null, exception.id)}
              />
            </div>
          )}
          {exception.reviewStatus === "OUTSTANDING" && involved && <p className="mt-2 text-xs text-muted-foreground">Someone who did not prepare, submit or approve this payroll has to do the review: an authorised Finance or Payroll person, or an authorised external accountant.</p>}
        </>
      )}
      {mayAsk && eligible && (
        <SmartForm
          columns={3}
          submitLabel="Ask for the exception"
          fields={[
            { name: "reason", label: "Why you need it", required: true, span: 3 },
            {
              name: "acknowledged",
              label: "I am the only person who can run payroll here and I prepared this payroll myself. I am being given authority to approve it for this one payroll only, my permanent permissions do not change, and an independent review must follow within five working days.",
              type: "checkbox",
              required: true,
              span: 3,
            },
          ]}
          action={requestExceptionAction.bind(null, run.id)}
        />
      )}
      {mayAsk && !eligible && problems.length > 0 && <p className="text-xs text-muted-foreground">{problems.join(" ")}</p>}
    </Section>
  );
}
