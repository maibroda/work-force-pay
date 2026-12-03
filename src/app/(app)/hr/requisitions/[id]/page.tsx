import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getRequisition } from "@/server/services/recruitment";
import { listCriteria } from "@/server/services/recruitment-panel";
import { listScreeningCriteria } from "@/server/services/recruitment-screening";
import { vacancyStatus } from "@/server/services/recruitment-internal";
import { listRecruitmentCosts } from "@/server/services/recruitment-analytics";
import { COST_CATEGORIES, COST_CATEGORY_LABELS } from "@/lib/recruitment-metrics";
import { asKobo, koboToNumber, sumKobo } from "@/lib/money-exact";
import { fmtDate } from "@/lib/dates";
import { naira } from "@/lib/money";
import { fullName } from "@/lib/utils";
import { FormPanel, KV, PageHeader, Section, Empty } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { SmartForm } from "@/components/smart-form";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  addCandidateAction,
  approveRequisitionAction,
  closeRequisitionAction,
  holdRequisitionAction,
  rejectRequisitionAction,
} from "@/app/actions/hr-lifecycle";
import { setCriteriaAction } from "@/app/actions/recruitment-panel";
import { setScreeningCriteriaAction } from "@/app/actions/recruitment-screening";
import { publishVacancyAction, unpublishVacancyAction } from "@/app/actions/recruitment-internal";
import { addRecruitmentCostAction, voidRecruitmentCostAction } from "@/app/actions/recruitment-costs";

const SOURCES = ["REFERRAL", "JOB_BOARD", "WALK_IN", "AGENCY", "INTERNAL", "SOCIAL_MEDIA", "OTHER"];

export default async function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePage("hr.view");
  const { id } = await params;
  const r = await getRequisition(ctx, id);
  if (!r) notFound();
  const manage = can(ctx.role, "hr.manage");
  const approve = can(ctx.role, "hr.approve");
  const hired = r.candidates.filter((c) => c.stage === "HIRED").length;
  // an internal move fills a position but is not a hire (it is counted apart, so hiring figures stay about new people)
  const moved = r.candidates.filter((c) => c.stage === "MOVED").length;
  const ownRequest = r.requestedById === ctx.userId;
  // the scoring criteria for interview panels are set by HR (recruitment.assess) alone
  const assess = can(ctx.role, "recruitment.assess");
  const criteria = assess ? await listCriteria(ctx, id) : [];
  const screening = assess ? await listScreeningCriteria(ctx, id) : [];
  const vacancy = manage && r.status === "APPROVED" ? await vacancyStatus(ctx, id) : null;
  const costs = await listRecruitmentCosts(ctx, id);
  const costTotal = koboToNumber(sumKobo(costs.filter((c) => !c.voided).map((c) => asKobo(c.kobo))));
  return (
    <>
      <PageHeader
        title={`${r.requisitionNumber} — ${r.title}`}
        crumbs={[{ href: "/hr/requisitions", label: "Requisitions" }]}
        description={
          <span className="flex items-center gap-2">
            <StatusBadge status={r.status} /> {hired + moved} of {r.headcount} position(s) filled{moved ? ` (${moved} by internal move)` : ""}
          </span>
        }
        actions={
          <>
            {approve && r.status === "PENDING_APPROVAL" && !ownRequest && (
              <>
                <ActionButton action={approveRequisitionAction.bind(null, r.id)} variant="success">
                  Approve
                </ActionButton>
                <ActionButton action={rejectRequisitionAction.bind(null, r.id)} reason reasonPlaceholder="Reason for rejecting" variant="outline">
                  Reject
                </ActionButton>
              </>
            )}
            {manage && r.status === "APPROVED" && (
              <ActionButton action={holdRequisitionAction.bind(null, r.id, true)} variant="outline">
                Put on hold
              </ActionButton>
            )}
            {manage && r.status === "ON_HOLD" && (
              <ActionButton action={holdRequisitionAction.bind(null, r.id, false)} variant="outline">
                Resume
              </ActionButton>
            )}
            {manage && ["APPROVED", "ON_HOLD", "PENDING_APPROVAL"].includes(r.status) && (
              <ActionButton action={closeRequisitionAction.bind(null, r.id)} reason reasonPlaceholder="Why is it being closed?" variant="outline">
                Close
              </ActionButton>
            )}
          </>
        }
      />
      {r.status === "PENDING_APPROVAL" && ownRequest && (
        <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You raised this requisition, so someone else has to approve it.
        </p>
      )}
      <Section title="Details">
        <KV
          cols={4}
          items={[
            ["Category", r.category.name],
            ["Department", r.department?.name],
            ["Cost center", r.costCenter ? `${r.costCenter.code} — ${r.costCenter.name}` : "—"],
            ["Hiring manager", r.hiringManager ? `${r.hiringManager.employeeNumber} — ${fullName(r.hiringManager)}` : "—"],
            ["Positions", r.headcount],
            ["Employment type", r.employmentType.replace(/_/g, " ")],
            ["Budgeted monthly gross", r.budgetedMonthlyGross ? naira(r.budgetedMonthlyGross) : "—"],
            ["Target start", fmtDate(r.targetStartDate)],
            ["Raised by", `${r.requestedBy} · ${fmtDate(r.createdAt)}`],
            ["Decision", r.approvedBy ? `${r.approvedBy} · ${fmtDate(r.approvedAt)}` : "—"],
            ["Decision note", r.decisionNote],
            ["Justification", r.justification],
          ]}
        />
      </Section>

      {assess && (
        <Section
          title="Scoring criteria for interview panels"
          description="Three to six things every panel member scores each candidate on (1 to 5). They can be changed until the first scorecard is submitted."
          actions={
            <Link className="text-sm text-primary underline" href={`/hr/requisitions/${r.id}/comparison`}>
              Compare candidates
            </Link>
          }
        >
          <SmartForm
            columns={3}
            submitLabel="Save the criteria"
            resetOnSuccess={false}
            action={setCriteriaAction.bind(null, r.id)}
            fields={[1, 2, 3, 4, 5, 6].map((n) => ({ name: `c${n}`, label: `Criterion ${n}${n <= 3 ? "" : " (optional)"}`, required: n <= 3, defaultValue: criteria[n - 1]?.name ?? "" }))}
          />
        </Section>
      )}

      {vacancy && (
        <Section
          title="Vacancy inside the company"
          description="Publish this role to employees with a deadline and a short summary written for them. Employees never see the justification, the budget or the hiring manager. An application goes to HR only; nobody else is told, including the applicant's manager."
          actions={
            vacancy.published && (
              <ActionButton action={unpublishVacancyAction.bind(null, r.id)} confirm="Take the vacancy down? Applications already made stay." variant="outline">
                Take down
              </ActionButton>
            )
          }
        >
          <p className="mb-3 text-sm">{vacancy.published ? (vacancy.open ? `Published: open to employees until ${vacancy.deadline}.` : `Published, but closed: the deadline (${vacancy.deadline}) has passed.`) : "Not published."}</p>
          <SmartForm
            columns={2}
            submitLabel={vacancy.published ? "Update the vacancy" : "Publish the vacancy"}
            resetOnSuccess={false}
            action={publishVacancyAction.bind(null, r.id)}
            fields={[
              { name: "deadline", label: "Last day to apply", type: "date", required: true, defaultValue: vacancy.deadline ?? "" },
              { name: "summary", label: "Summary for employees (20 to 600 characters)", type: "textarea", required: true, span: 2, defaultValue: vacancy.summary ?? "" },
            ]}
          />
        </Section>
      )}
      {assess && (
        <Section
          title="Screening criteria"
          description="What to check each candidate against before interviews: one to ten, each a must-have or preferred. HR records met, not met or unclear with the evidence. This is advice for the people deciding: it never orders, filters or rejects anyone. It can be changed until the first answer is recorded."
          actions={
            <Link className="text-sm text-primary underline" href={`/hr/requisitions/${r.id}/screening`}>
              Screening overview
            </Link>
          }
        >
          <SmartForm
            columns={2}
            submitLabel="Save the screening criteria"
            resetOnSuccess={false}
            action={setScreeningCriteriaAction.bind(null, r.id)}
            fields={[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [
              { name: `n${n}`, label: `Criterion ${n}${n === 1 ? "" : " (optional)"}`, required: n === 1, defaultValue: screening[n - 1]?.name ?? "" },
              { name: `k${n}`, label: "Kind", type: "select" as const, defaultValue: screening[n - 1]?.kind ?? "PREFERRED", options: [{ value: "MUST_HAVE", label: "Must have" }, { value: "PREFERRED", label: "Preferred" }] },
            ])}
          />
        </Section>
      )}

      <Section title={`Candidates (${r.candidates.length})`} flush>
        <Table>
          <THead>
            <TR>
              <TH>Candidate</TH>
              <TH>Name</TH>
              <TH>Source</TH>
              <TH>Interviews</TH>
              <TH>Vetting</TH>
              <TH>Stage</TH>
            </TR>
          </THead>
          <TBody>
            {r.candidates.map((c) => (
              <TR key={c.id}>
                <TD className="font-mono text-xs">
                  <Link className="text-primary underline" href={`/hr/candidates/${c.id}`}>
                    {c.candidateNumber}
                  </Link>
                </TD>
                <TD>
                  {c.firstName} {c.lastName}
                </TD>
                <TD className="text-xs">{c.source.replace(/_/g, " ")}</TD>
                <TD className="text-xs">
                  {c.interviews.filter((i) => i.completedAt).length}/{c.interviews.length} done
                </TD>
                <TD className="text-xs">
                  {c.checks.length ? `${c.checks.filter((k) => k.status === "CLEARED" || k.status === "WAIVED").length}/${c.checks.length} cleared` : "—"}
                </TD>
                <TD>
                  <StatusBadge status={c.stage} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {!r.candidates.length && <Empty>No candidates yet.</Empty>}
      </Section>

      {manage && r.status === "APPROVED" && (
        <FormPanel title="Add a candidate">
          <SmartForm
            columns={3}
            submitLabel="Add candidate"
            action={addCandidateAction}
            fields={[
              { name: "requisitionId", label: "", type: "hidden", defaultValue: r.id },
              { name: "firstName", label: "First name", required: true },
              { name: "lastName", label: "Last name", required: true },
              { name: "phone", label: "Phone" },
              { name: "email", label: "Email", type: "email" },
              { name: "source", label: "Source", type: "select", defaultValue: "OTHER", options: SOURCES.map((s) => ({ value: s, label: s.replace(/_/g, " ") })) },
              { name: "expectedMonthlyGross", label: "Expected monthly gross (₦)", type: "number", min: 1 },
              { name: "resumeReference", label: "CV / application reference", span: 3 },
              { name: "notes", label: "Notes", type: "textarea", span: 3 },
            ]}
          />
        </FormPanel>
      )}
      <Section title="Recruitment costs" description="Cash costs of filling this requisition (agency fees, adverts, tests, vetting checks, referral bonuses, travel). Staff time and salaries are not recorded here. They feed cost per hire under Analytics. A line is voided with a reason, never deleted.">
        {costs.length === 0 ? (
          <Empty>No cost recorded.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>What for</TH>
                <TH className="text-right">Amount</TH>
                <TH>Note</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {costs.map((c) => (
                <TR key={c.id} className={c.voided ? "text-muted-foreground line-through" : ""}>
                  <TD>{fmtDate(c.incurredOn)}</TD>
                  <TD>{COST_CATEGORY_LABELS[c.category as (typeof COST_CATEGORIES)[number]] ?? c.category}</TD>
                  <TD className="text-right tabular-nums">{naira(c.amount)}</TD>
                  <TD className="text-xs">{c.note ?? ""}</TD>
                  <TD>
                    {c.voided ? (
                      <span className="text-xs no-underline">Voided: {c.voidReason}</span>
                    ) : (
                      manage && (
                        <ActionButton action={voidRecruitmentCostAction.bind(null, c.id)} reason reasonPlaceholder="Why void this line?" variant="outline">
                          Void
                        </ActionButton>
                      )
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <p className="mt-2 text-sm font-medium">Total recorded: {naira(costTotal)}</p>
        {manage && (
          <div className="mt-3">
            <SmartForm
              columns={3}
              submitLabel="Add the cost"
              action={addRecruitmentCostAction.bind(null, r.id)}
              fields={[
                { name: "category", label: "What for", type: "select", required: true, options: COST_CATEGORIES.map((k) => ({ value: k, label: COST_CATEGORY_LABELS[k] })) },
                { name: "amount", label: "Amount (₦)", type: "number", required: true, min: 0.01 },
                { name: "incurredOn", label: "Date", type: "date", required: true },
                { name: "note", label: "Note (invoice reference, supplier; at most 200 characters)", span: 3 },
              ]}
            />
          </div>
        )}
      </Section>
    </>
  );
}
