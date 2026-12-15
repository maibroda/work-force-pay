import { requirePage } from "@/lib/auth/session";
import { fmtDate } from "@/lib/dates";
import { minimumWageStatus } from "@/server/services/minimum-wage-status";
import { minimumWageSettingOverview } from "@/server/services/minimum-wage-setting";
import { ActionButton } from "@/components/action-button";
import { Empty, KV, PageHeader, Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { decideMinimumWageChangeAction, requestMinimumWageOffAction, switchMinimumWageOnAction } from "@/app/actions/minimum-wage";

const OUTCOME = {
  REQUESTED: { label: "Waiting for approval", tone: "amber" },
  APPLIED: { label: "Applied", tone: "green" },
  DECLINED: { label: "Declined", tone: "gray" },
} as const;

const REASON_HINT = "Why? (at least 20 characters)";

export default async function MinimumWagePage() {
  const ctx = await requirePage("payroll.view");
  const [s, o] = await Promise.all([minimumWageStatus(ctx), minimumWageSettingOverview(ctx)]);
  const pending = o.pending;
  const askedByMe = pending ? pending.requestedByUserId === ctx.userId : false;

  return (
    <>
      <PageHeader
        title="Minimum wage"
        description="The statutory minimum wage (the pay floor) this company is held to, whether the rule has been verified, and who may switch the requirement off. This is not the PAYE low-earner exemption. For now this page is information only: it does not stop a payroll."
      />

      <Section title="Does the requirement apply to this company?">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge tone={o.applies ? "green" : "amber"}>{o.applies ? "Applies" : "Switched off"}</Badge>
          <span className="text-muted-foreground">
            {o.applies
              ? "Every company starts with the requirement on. Only a request, approved by a different Company Administrator, can switch it off."
              : "The requirement has been switched off for this company through an approved request (see the history below)."}
          </span>
        </div>
      </Section>

      <Section
        title={s.current ? `The rule in force on ${fmtDate(s.onDate)}` : "The rule in force"}
        description="This is the company's own copy, published to it by the bureau after HR and Finance signed it. The company cannot change it."
      >
        {!s.current ? (
          <Empty>
            {s.bureauClient
              ? "No minimum wage rule has been published to this company yet. The bureau enters it, HR and Finance each sign it, and the bureau then publishes it."
              : "This company is not a client of a bureau, so there is no bureau library rule to show."}
          </Empty>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {s.verdict ? <Badge tone={s.verdict.verified ? "green" : "red"}>{s.verdict.verified ? "Verified" : "Not verified"}</Badge> : <Badge tone="gray">Nothing to verify against</Badge>}
              <span className="text-muted-foreground">
                Version {s.current.version}, from {fmtDate(s.current.effectiveFrom)}
                {s.current.effectiveTo ? ` to ${fmtDate(s.current.effectiveTo)}` : ""}.
              </span>
            </div>

            {s.verdict && (
              <div className="text-sm">
                {s.verdict.verified ? (
                  <ul className="list-disc pl-5">
                    {s.verdict.signedBy.map((x) => (
                      <li key={x.slot}>
                        Signed by {x.slot === "HR" ? "HR" : "Finance"}: {x.name}, {fmtDate(x.at)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded bg-red-50 px-3 py-2 text-red-800">{s.verdict.reason}</p>
                )}
              </div>
            )}

            <KV cols={3} items={s.current.description.lines.map((l): [string, string] => [l.label, l.value])} />

            {s.current.description.states.length > 0 && (
              <Table>
                <THead>
                  <TR>
                    <TH>State (decided by the state of the site)</TH>
                    <TH className="text-right">Amount</TH>
                  </TR>
                </THead>
                <TBody>
                  {s.current.description.states.map((x) => (
                    <TR key={x.state}>
                      <TD>{x.state}</TD>
                      <TD className="text-right">{x.amount}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </div>
        )}
        {s.next && (
          <p className="mt-3 text-sm text-muted-foreground">
            Next version: {s.next.version}, from {fmtDate(s.next.effectiveFrom)}.
          </p>
        )}
      </Section>

      <Section
        title="Switching the requirement off or on"
        description="Switching it off removes the requirement for this company only; it never makes an unverified rule verified. One person asks and a different Company Administrator decides, so a company with only one Company Administrator cannot switch it off. Switching it back on needs only a reason."
      >
        {o.applies ? (
          pending ? (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <Badge tone="amber">Waiting for approval</Badge>
                <span>
                  {pending.requestedBy} asked on {fmtDate(pending.requestedAt)} to switch the requirement off.
                </span>
              </div>
              <p className="whitespace-pre-wrap rounded bg-muted px-3 py-2">{pending.reason}</p>
              {o.canApprove && !askedByMe ? (
                <div className="flex flex-wrap gap-2">
                  <ActionButton action={decideMinimumWageChangeAction.bind(null, pending.id, "APPROVE")} reason reasonPlaceholder={REASON_HINT} variant="success">
                    Approve: switch the requirement off
                  </ActionButton>
                  <ActionButton action={decideMinimumWageChangeAction.bind(null, pending.id, "DECLINE")} reason reasonPlaceholder={REASON_HINT} variant="outline">
                    Decline: keep it on
                  </ActionButton>
                </div>
              ) : o.canApprove ? (
                <p className="text-muted-foreground">You asked for this, so a different Company Administrator has to approve or decline it.</p>
              ) : (
                <p className="text-muted-foreground">It waits for a Company Administrator who did not ask for it. Your role cannot decide it.</p>
              )}
            </div>
          ) : o.canRequest ? (
            <ActionButton action={requestMinimumWageOffAction} reason reasonPlaceholder={REASON_HINT} variant="outline">
              Ask to switch the requirement off
            </ActionButton>
          ) : (
            <p className="text-sm text-muted-foreground">Only a Company Administrator can ask to switch the requirement off.</p>
          )
        ) : o.canRequest ? (
          <ActionButton action={switchMinimumWageOnAction} reason reasonPlaceholder={REASON_HINT} variant="success">
            Switch the requirement back on
          </ActionButton>
        ) : (
          <p className="text-sm text-muted-foreground">Only a Company Administrator can switch the requirement back on.</p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">Reasons are kept on the record below. The audit log keeps only who, when and what changed, never the reason text.</p>
      </Section>

      <Section title="History of changes" flush>
        <Table>
          <THead>
            <TR>
              <TH>Asked</TH>
              <TH>Wanted</TH>
              <TH>Reason</TH>
              <TH>Outcome</TH>
              <TH>Decided by</TH>
              <TH>Decision reason</TH>
            </TR>
          </THead>
          <TBody>
            {o.history.map((h) => (
              <TR key={h.id}>
                <TD className="text-xs">
                  {h.requestedBy}
                  <br />
                  {fmtDate(h.requestedAt)}
                </TD>
                <TD>{h.requestedApplies ? "Switch on" : "Switch off"}</TD>
                <TD className="whitespace-normal text-xs">{h.reason}</TD>
                <TD>
                  <Badge tone={OUTCOME[h.status].tone}>{OUTCOME[h.status].label}</Badge>
                </TD>
                <TD className="text-xs">
                  {h.decidedBy ?? "—"}
                  {h.decidedAt ? (
                    <>
                      <br />
                      {fmtDate(h.decidedAt)}
                    </>
                  ) : null}
                </TD>
                <TD className="whitespace-normal text-xs">{h.decisionReason ?? "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {!o.history.length && <Empty>The requirement has never been changed.</Empty>}
      </Section>
    </>
  );
}
