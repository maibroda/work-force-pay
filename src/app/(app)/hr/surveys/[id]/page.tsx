import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { canCtx } from "@/lib/hr-functions";
import { BREAKDOWN_LABELS, MIN_RESPONSES, SCALE_LABELS } from "@/lib/survey";
import { ACTION_STATUSES, ACTION_STATUS_LABELS } from "@/lib/survey-actions";
import { actionOwnerOptions, getSurvey, listActions, results } from "@/server/services/survey";
import { BusinessError } from "@/server/services/_base";
import { fmtDate } from "@/lib/dates";
import { Empty, PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { OpenSurveyWithSheet, ReissueCode } from "@/components/survey-code-tools";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { addActionAction, addQuestionAction, closeSurveyAction, hideCommentAction, openSurveyAction, reissueCodeAction, removeQuestionAction, setFollowUpAction, startAssistedSessionAction, updateActionAction } from "@/app/actions/survey";

type Summary = { shown: boolean; count: number | null; average: number | null; distribution: Record<string, number> | null };
const cell = (s: Summary | null | undefined) => (!s ? "—" : s.shown ? `${s.average} (${s.count} answers)` : "fewer than 5");
type Nps = { shown: boolean; count: number | null; promoters: number | null; passives: number | null; detractors: number | null; enps: number | null; distribution: Record<string, number> | null };
const npsCell = (n: Nps | null | undefined) => (!n ? "—" : n.shown ? `eNPS ${n.enps} (${n.promoters} promoters, ${n.passives} passives, ${n.detractors} detractors; ${n.count} answers)` : "fewer than 5");

export default async function SurveyPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePage("survey.manage");
  const { id } = await params;
  let s;
  try {
    s = await getSurvey(ctx, id);
  } catch (e) {
    if (e instanceof BusinessError) notFound();
    throw e;
  }
  const closed = s.state === "CLOSED";
  const r = closed ? await results(ctx, id) : null;
  const canAssist = canCtx(ctx, "survey.assist");
  const tracked = s.state !== "DRAFT";
  const [actions, owners] = tracked ? await Promise.all([listActions(ctx, id), actionOwnerOptions(ctx)]) : [[], []];
  return (
    <>
      <PageHeader title={s.title} description={`${s.intro ? s.intro + " " : ""}Opens ${fmtDate(s.opensOn)}, closes ${fmtDate(s.closesOn)}.`} />
      <Section title="Status" description="HR sees counts only: no screen or export lists who took part.">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge tone={s.state === "OPEN" ? "green" : s.state === "CLOSED" ? "amber" : "gray"}>{s.state === "DRAFT" ? "Draft" : s.state === "SCHEDULED" ? "Opens later" : s.state === "OPEN" ? "Open" : "Closed"}</Badge>
          {s.state !== "DRAFT" && (
            <span>
              {s.participation.took} of {s.participation.invited} have taken part
            </span>
          )}
          {(s.state === "OPEN" || s.state === "SCHEDULED") && (
            <ActionButton action={closeSurveyAction.bind(null, s.id)} confirm="Close the survey now? Results are shown once it is closed, and it cannot be reopened." variant="outline">
              Close the survey
            </ActionButton>
          )}
        </div>
        {s.participation.byRole.shown.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">By role (shown only for groups of ten or more invited): {s.participation.byRole.shown.map((g) => `${g.label} ${g.took} of ${g.invited}`).join("; ")}.</p>
        )}
      </Section>

      <Section title={`Questions (${s.questions.length})`} description="A statement is rated from 1 (strongly disagree) to 5 (strongly agree); a comment is optional free text. At most 15 questions. They can be changed only while the survey is a draft.">
        {s.questions.length === 0 ? (
          <Empty>No question yet.</Empty>
        ) : (
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {s.questions.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-2">
                {q.text} <span className="text-xs text-muted-foreground">({q.kind === "SCALE" ? "rated 1 to 5" : q.kind === "NPS" ? "scored 0 to 10" : "comment"})</span>
                {s.state === "DRAFT" && (
                  <ActionButton action={removeQuestionAction.bind(null, q.id)} confirm="Remove this question?" variant="outline">
                    Remove
                  </ActionButton>
                )}
              </li>
            ))}
          </ol>
        )}
        {s.state === "DRAFT" && (
          <div className="mt-3">
            <SmartForm
              columns={3}
              submitLabel="Add the question"
              action={addQuestionAction.bind(null, s.id)}
              fields={[
                { name: "kind", label: "Kind", type: "select", required: true, options: [{ value: "SCALE", label: "A statement rated 1 to 5" }, { value: "NPS", label: "A recommend question scored 0 to 10 (gives the eNPS)" }, { value: "COMMENT", label: "An optional comment" }] },
                { name: "text", label: "The question or statement", required: true, span: 2 },
              ]}
            />
          </div>
        )}
      </Section>

      {s.state === "DRAFT" && (
        <Section title="Open the survey" description="Opening makes one access code for each invited employee. The sheet of codes is shown once, to print and hand out.">
          <OpenSurveyWithSheet open={openSurveyAction.bind(null, s.id)} />
        </Section>
      )}

      {s.state === "OPEN" && (
        <Section title="Employees without a login" description="They answer with their own access code: on their phone (open this survey's address, shown below, or scan a QR code of it), on a shared company device, or in an assisted session. An assisted session is run only by an authorised HR representative, never a supervisor: the employee types their own code and answers alone.">
          <p className="text-sm">
            Survey address: <b className="font-mono">/survey/{s.id}</b>
          </p>
          <div className="mt-3 space-y-3">
            <ReissueCode reissue={reissueCodeAction.bind(null, s.id)} />
            {canAssist && (
              <SmartForm
                columns={2}
                submitLabel="Start an assisted session"
                action={startAssistedSessionAction.bind(null, s.id)}
                fields={[{ name: "deviceLabel", label: "Which device? (for the record, e.g. Tablet, Ikeja gate)", required: true }]}
              />
            )}
          </div>
        </Section>
      )}

      {closed && r && (
        <>
          <Section title="Results" description={r.purged ? "The raw answers were deleted at the end of the retention period; these anonymised results are kept." : `Shown only from ${MIN_RESPONSES} answers. A role or department appears on its own only with at least ten invited and five answers; smaller groups are combined, and a second group is hidden when exactly one would be, so none can be worked out by subtraction.`}>
            <p className="mb-3 text-sm">
              {r.participation.took} of {r.participation.invited} took part. {r.responses === null ? `Fewer than ${MIN_RESPONSES} answers: nothing is shown.` : `${r.responses} submissions.`}
            </p>
            <p className="mb-3 text-xs text-muted-foreground">Broken down by {BREAKDOWN_LABELS[r.breakdownBy].toLowerCase()} only (chosen when the survey was created): one breakdown per survey, so two views cannot be subtracted to reveal a small group.</p>
            {r.questions.map((q) => (
              <div key={q.id} className="mb-4 rounded border p-3">
                <p className="text-sm font-medium">{q.text}</p>
                {q.kind !== "COMMENT" ? (
                  <>
                    {q.kind === "NPS" ? (
                      <>
                        <p className="mt-1 text-sm">Overall: {npsCell(q.nps as Nps | null)}</p>
                        {(q.nps as Nps | null)?.shown && (q.nps as Nps).distribution && (
                          <p className="text-xs text-muted-foreground">{Object.entries((q.nps as Nps).distribution!).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="mt-1 text-sm">Overall: {cell(q.summary as Summary | null)}</p>
                        {(q.summary as Summary | null)?.shown && (q.summary as Summary).distribution && (
                          <p className="text-xs text-muted-foreground">{Object.entries((q.summary as Summary).distribution!).map(([k, v]) => `${k} ${SCALE_LABELS[Number(k)]}: ${v}`).join(" · ")}</p>
                        )}
                      </>
                    )}
                    {(
                      [
                        ["role", q.byRole],
                        ["department", q.byDepartment],
                        ["state", q.byState],
                        ["site", q.bySite],
                      ] as const
                    ).map(
                      ([name, g]) =>
                        g && (
                          <div key={name} className="mt-2 text-xs">
                            <b>By {name}:</b>{" "}
                            {g.shown.map((x) => `${x.label} ${q.kind === "NPS" ? npsCell(x.nps as Nps | null) : cell(x.summary as Summary | null)}`).join("; ") || `no ${name} is shown on its own`}
                            {g.other && `; other ${name}s combined: ${g.other.shown ? (q.kind === "NPS" ? npsCell(g.other.nps as Nps | null) : cell(g.other.summary as Summary | null)) : "not shown"}`}
                          </div>
                        ),
                    )}
                  </>
                ) : q.comments === null ? (
                  <p className="mt-1 text-xs text-muted-foreground">{r.purged ? "Comments are not kept after the raw answers are deleted." : !r.commentsVisible ? "The words of the comments are shown to the HR administrator only." : `Comments are shown from ${MIN_RESPONSES} answers.`}</p>
                ) : (
                  <ul className="mt-2 space-y-2 text-sm">
                    {q.comments.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-start gap-2">
                        <span className="max-w-xl whitespace-pre-line">{c.text}</span>
                        <ActionButton action={hideCommentAction.bind(null, c.id)} reason reasonPlaceholder="Why hide it? e.g. it names a person (required)" variant="outline">
                          Hide
                        </ActionButton>
                      </li>
                    ))}
                    {q.comments.length === 0 && <li className="text-xs text-muted-foreground">No comments.</li>}
                  </ul>
                )}
              </div>
            ))}
          </Section>
          <Section title="What we are doing about it" description="Every invited employee can read this on My surveys.">
            <SmartForm columns={1} submitLabel="Save" action={setFollowUpAction.bind(null, s.id)} resetOnSuccess={false} fields={[{ name: "followUp", label: "A short note", type: "textarea", required: true, defaultValue: s.followUp ?? "" }]} />
          </Section>
        </>
      )}
      {tracked && (
        <Section title="Action tracker" description="What management is doing about this survey. Only people who manage surveys see it: employees do not, and it never points at an answer or a person who answered.">
          {actions.length === 0 ? (
            <Empty>No action yet.</Empty>
          ) : (
            <ul className="space-y-3">
              {actions.map((a) => (
                <li key={a.id} className="rounded border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <b>{a.title}</b>
                    <Badge tone={a.status === "DONE" ? "green" : a.status === "DROPPED" ? "gray" : a.status === "IN_PROGRESS" ? "blue" : "amber"}>{ACTION_STATUS_LABELS[a.status]}</Badge>
                    {a.overdue && <Badge tone="red">Overdue</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Owner {a.ownerName} · due {fmtDate(a.dueOn)}
                    {a.outcome ? ` · outcome: ${a.outcome}` : ""}
                  </p>
                  <div className="mt-2">
                    <SmartForm
                      columns={3}
                      submitLabel="Update"
                      action={updateActionAction.bind(null, a.id)}
                      resetOnSuccess={false}
                      fields={[
                        { name: "status", label: "Status", type: "select", required: true, defaultValue: a.status, options: ACTION_STATUSES.map((x) => ({ value: x, label: ACTION_STATUS_LABELS[x] })) },
                        { name: "outcome", label: "Outcome (needed when done or dropped)", span: 2, defaultValue: a.outcome ?? "" },
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <SmartForm
              columns={3}
              submitLabel="Add an action"
              action={addActionAction.bind(null, s.id)}
              fields={[
                { name: "title", label: "What will be done", required: true, span: 3 },
                { name: "ownerUserId", label: "Owner", type: "select", required: true, options: owners },
                { name: "dueOn", label: "Due on", type: "date", required: true },
              ]}
            />
          </div>
        </Section>
      )}
    </>
  );
}
