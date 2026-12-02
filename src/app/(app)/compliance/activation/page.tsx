import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { activationOverview } from "@/server/services/policy-activation";
import { PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { decideActivationAction, requestActivationAction, setProductionFlagAction } from "@/app/actions/policy-activation";

/** An activation request's state in words and colour (local, so the shared status colours are untouched). */
const RESULT: Record<string, { label: string; tone: "amber" | "green" | "gray" | "red" }> = {
  REQUESTED: { label: "Waiting for approval", tone: "amber" },
  APPLIED: { label: "Approved and switched on", tone: "green" },
  DECLINED: { label: "Declined", tone: "gray" },
  REFUSED: { label: "Refused: a review does not approve it", tone: "red" },
};
const ResultBadge = ({ status }: { status: string }) => <Badge tone={RESULT[status]?.tone ?? "gray"}>{RESULT[status]?.label ?? status}</Badge>;

export default async function ActivationPage() {
  const ctx = await requirePage("policy.view");
  const o = await activationOverview(ctx);
  const mayAsk = can(ctx.role, "settings.manage");
  const founder = can(ctx.role, "policy.production.set");
  const hourlyOn = o.kinds.find((k) => k.kind === "HOURLY_PAY_ON")?.on ?? false;
  return (
    <>
      <PageHeader
        title="Activation"
        description="In a production company, hourly pay and the recovery of overpaid holiday pay can be switched on only here: one person asks, a different person the founder has granted the right approves, and only while the legal reviews are recorded as approved as built. Switching either off is always allowed. A review being recorded is the adviser's, never the software's."
      />
      <Section title="Is this a production company?">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge tone={o.production.isProduction ? "violet" : "gray"}>{o.production.isProduction ? "Production company" : "Not a production company"}</Badge>
          {o.production.flagged && o.company.productionSetBy && o.company.productionSetAt && (
            <span className="text-muted-foreground">
              Marked by {o.company.productionSetBy} on {fmtDate(o.company.productionSetAt)}.
            </span>
          )}
          {o.production.bureauClientActive && <span className="text-muted-foreground">A client of a bureau with an active engagement.</span>}
          {founder && (
            <ActionButton action={setProductionFlagAction.bind(null, !o.production.flagged)} reason variant={o.production.flagged ? "outline" : "success"}>
              {o.production.flagged ? "Take the production mark off" : "Mark as a production company"}
            </ActionButton>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          A bureau&apos;s client with an active engagement is a production company already. Any other company is one only when the founder marks it. A company that is not production switches these on directly, exactly as before: nothing here stops it.
        </p>
      </Section>

      {o.kinds.map((k) => {
        const mine = k.pending?.requestedByUserId === ctx.userId;
        const recoveryNeedsHourly = k.kind === "HOLIDAY_RECOVERY_ON" && !hourlyOn;
        return (
          <Section key={k.kind} title={k.title} description={k.what}>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <StatusBadge status={k.on ? "ON" : "OFF"} />
              <span className="text-muted-foreground">Needs the reviews of {k.required.join(", ")} recorded as approved as built.</span>
            </div>
            {!k.on && (
              <div className="mt-3 text-sm">
                {k.gate.open ? (
                  <p>
                    <b>{o.production.isProduction ? "The gate is open:" : "For information:"}</b> every review it needs is recorded as approved as built.
                  </p>
                ) : (
                  <>
                    <p>
                      {o.production.isProduction ? (
                        <>
                          <b>The gate is closed.</b> Held back by:
                        </>
                      ) : (
                        <>
                          <b>For information, not enforced here (this is not a production company).</b> In a production company it would be held back by:
                        </>
                      )}
                    </p>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {k.gate.blockers.map((b) => (
                        <li key={b.ref}>
                          <Link className="text-primary underline" href={`/compliance/policies/${b.ref}`}>
                            {b.ref} {b.name}
                          </Link>
                          : <StatusBadge status={b.status} /> <span className="text-muted-foreground">{b.reason}.</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {k.pending && (
              <div className="mt-3 rounded-md border bg-muted/30 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <ResultBadge status="REQUESTED" />
                  <span>
                    Asked by {k.pending.requestedBy} on {fmtDate(k.pending.requestedAt)}: {k.pending.reason}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {o.canApprove && !mine ? (
                    <>
                      <ActionButton action={decideActivationAction.bind(null, k.pending.id, "APPROVE")} reason variant="success">
                        Approve and switch on
                      </ActionButton>
                      <ActionButton action={decideActivationAction.bind(null, k.pending.id, "DECLINE")} reason variant="outline">
                        Decline
                      </ActionButton>
                    </>
                  ) : mine ? (
                    <span className="text-muted-foreground">You asked for this, so someone else has to approve or decline it.</span>
                  ) : (
                    <span className="text-muted-foreground">Waiting for a person the founder has granted the right to approve.</span>
                  )}
                </div>
              </div>
            )}
            {o.production.isProduction && !k.on && !k.pending && mayAsk && (
              <div className="mt-3">
                {recoveryNeedsHourly ? (
                  <p className="text-sm text-muted-foreground">Hourly pay has to be on first.</p>
                ) : (
                  <ActionButton action={requestActivationAction.bind(null, k.kind)} reason variant="success">
                    Ask for this to be switched on
                  </ActionButton>
                )}
              </div>
            )}
            {!o.production.isProduction && !k.on && <p className="mt-3 text-sm text-muted-foreground">This is not a production company, so it is switched on directly (Payroll, Hourly pay).</p>}
          </Section>
        );
      })}

      <Section title="Every request, including the refused ones" flush>
        <Table>
          <THead>
            <TR>
              <TH>Switch</TH>
              <TH>Asked</TH>
              <TH>Reason given</TH>
              <TH>Result</TH>
              <TH>Decided</TH>
            </TR>
          </THead>
          <TBody>
            {o.history.map((h) => (
              <TR key={h.id}>
                <TD className="text-sm">{h.kind === "HOURLY_PAY_ON" ? "Hourly pay on" : "Recovery on"}</TD>
                <TD className="text-xs">
                  {fmtDate(h.requestedAt)} by {h.requestedBy}
                </TD>
                <TD className="text-xs">{h.reason}</TD>
                <TD>
                  <ResultBadge status={h.status} />
                </TD>
                <TD className="text-xs">{h.decidedAt ? `${fmtDate(h.decidedAt)}${h.decidedBy && h.status !== "REFUSED" ? ` by ${h.decidedBy}` : ""}: ${h.decisionReason ?? ""}` : "—"}</TD>
              </TR>
            ))}
            {!o.history.length && (
              <TR>
                <TD colSpan={5} className="py-6 text-center text-sm text-muted-foreground">
                  No request has been made.
                </TD>
              </TR>
            )}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
