import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { POLICY_REFS } from "@/lib/policy-register";
import { formatValue, type ValueField } from "@/lib/policy-values";
import { canRecordPolicyReview, getPolicy } from "@/server/services/policy-register";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { SmartForm } from "@/components/smart-form";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { recordFounderDecisionAction, recordPolicyReviewAction } from "@/app/actions/policy-register";

const OUTCOMES = [
  { value: "APPROVED_AS_BUILT", label: "Approved as built" },
  { value: "APPROVED_WITH_AMENDMENTS", label: "Approved with amendments" },
  { value: "CONFLICT", label: "Conflict" },
];

/** The approved-value inputs of the review form, pre-filled with what the company has in force today so the recorder only confirms or corrects them from the adviser's advice. Ignored for a conflict (nothing was approved). */
function valueFields(fields: ValueField[], suggested: Record<string, number | boolean | string | undefined>) {
  return fields.map((f) => {
    const base = { name: `value_${f.key}`, label: `Approved value: ${f.label}` };
    const def = suggested[f.key];
    if (f.kind === "bool") return { ...base, type: "checkbox" as const, defaultValue: def === undefined ? true : Boolean(def) };
    if (f.kind === "enum") return { ...base, type: "select" as const, options: f.options ?? [], defaultValue: typeof def === "string" ? def : undefined };
    return { ...base, type: "number" as const, defaultValue: typeof def === "number" ? def : undefined, help: f.kind === "percent" ? "A percentage, at most two decimal places" : undefined };
  });
}

export default async function PolicyPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  if (!(POLICY_REFS as readonly string[]).includes(ref)) notFound();
  const ctx = await requirePage("policy.view");
  const [p, mayRecord] = await Promise.all([getPolicy(ctx, ref), canRecordPolicyReview(ctx)]);
  const founder = can(ctx.role, "policy.founder.decide");
  const latest = p.reviews[0];
  return (
    <>
      <PageHeader
        title={`${p.ref}: ${p.name}`}
        description={p.category}
        crumbs={[{ href: "/compliance/policies", label: "Payroll policy register" }]}
        actions={<StatusBadge status={p.status} />}
      />
      <Section title="The company's policy, and what the software does today" description="Company policy, not a legal conclusion.">
        <p className="text-sm">{p.summary}</p>
        <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
          {p.governs.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      </Section>
      <Section title="How it is set up in this company today" description="Shown for information. It is never an approval, and changing it does not change the review.">
        <ul className="space-y-1 text-sm">
          {p.configuration.map((c) => (
            <li key={c.label}>
              <span className="text-muted-foreground">{c.label}:</span> {c.value}
            </li>
          ))}
        </ul>
      </Section>
      {p.fields.length > 0 && (
        <Section title="The values the review approved, against what is configured" description="A review approves the values below, and the activation gate needs this company's settings to be those values. A setting changed after the review re-opens it: the review itself is never changed.">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={p.valuesCheck.state === "MATCH" ? "green" : p.valuesCheck.state === "DIFFERENT" ? "red" : "amber"}>
              {p.valuesCheck.state === "MATCH" ? "Configuration matches the approved values" : p.valuesCheck.state === "DIFFERENT" ? "Configuration differs from the approved values" : "No approved values recorded"}
            </Badge>
          </div>
          <Table>
            <THead>
              <TR>
                <TH>Setting</TH>
                <TH>Approved by the latest review</TH>
                <TH>Configured in this company</TH>
              </TR>
            </THead>
            <TBody>
              {p.fields.map((f) => {
                const diffs = p.valuesCheck.differences.filter((x) => x.key === f.key);
                const configured = diffs.length ? diffs.map((x) => `${x.actual} (${x.where})`).join("; ") : p.valuesCheck.state === "MATCH" ? formatValue(f, p.approvedValues?.[f.key]) : "—";
                return (
                  <TR key={f.key}>
                    <TD>{f.label}</TD>
                    <TD>{p.approvedValues && p.approvedValues[f.key] !== undefined ? formatValue(f, p.approvedValues[f.key]) : "—"}</TD>
                    <TD className={diffs.length ? "font-medium text-red-700" : ""}>{configured}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Section>
      )}
      <Section title={`Review history (${p.reviews.length})`} description="Newest first. A review is never edited: a later review is a new record and the earlier ones stay.">
        <ul className="space-y-4">
          {p.reviews.map((r) => (
            <li key={r.id} className="rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={r.outcome} />
                {r.reviewedOn ? <span>Reviewed {fmtDate(r.reviewedOn)}</span> : <span className="text-muted-foreground">No review yet</span>}
              </div>
              {r.reviewerName && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.reviewerName}, {r.reviewerFirm} ({r.reviewerCapacity}). Submitted {r.submittedOn ? fmtDate(r.submittedOn) : "—"}. Entered by {r.enteredBy}.
                </p>
              )}
              {r.approvedWording && (
                <p className="mt-2">
                  <b>Approved wording:</b> {r.approvedWording}
                </p>
              )}
              {r.approvedValues && typeof r.approvedValues === "object" && p.fields.length > 0 && (
                <p className="mt-2">
                  <b>Approved values:</b> {p.fields.filter((f) => (r.approvedValues as Record<string, never>)[f.key] !== undefined).map((f) => `${f.label}: ${formatValue(f, (r.approvedValues as Record<string, never>)[f.key])}`).join("; ")}
                </p>
              )}
              {r.requiredAmendments && (
                <p className="mt-2">
                  <b>{r.outcome === "CONFLICT" ? "Findings and recommended amendments:" : "Required amendments:"}</b> {r.requiredAmendments}
                </p>
              )}
              {r.evidence.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-xs">
                  {r.evidence.map((e) => (
                    <li key={e.id}>
                      <b>{e.title}</b>: {e.reference}
                      {e.description ? ` (${e.description})` : ""}
                    </li>
                  ))}
                </ul>
              )}
              {r.founderDecision && (
                <p className="mt-2 rounded bg-muted px-2 py-1 text-xs">
                  <b>Founder&apos;s decision ({r.founderDecision.kind === "AMEND_POLICY" ? "amend the policy" : "accept a documented difference"}), {fmtDate(r.founderDecision.decidedAt)}:</b> {r.founderDecision.decision} <i>({r.founderDecision.supportingReference})</i>. A decision is not an approval: the policy stays in conflict until a later review says otherwise.
                </p>
              )}
            </li>
          ))}
        </ul>
      </Section>
      {founder && latest?.outcome === "CONFLICT" && !latest.founderDecision && (
        <FormPanel title="Record the founder's decision on this conflict" open>
          <SmartForm
            columns={2}
            submitLabel="Record decision"
            action={recordFounderDecisionAction.bind(null, latest.id)}
            fields={[
              { name: "kind", label: "Decision", type: "select", required: true, options: [{ value: "AMEND_POLICY", label: "Amend the policy" }, { value: "ACCEPT_DOCUMENTED_DIFFERENCE", label: "Accept a documented difference (only where legally permissible)" }], span: 2 },
              { name: "decision", label: "The decision, in words", type: "textarea", required: true, span: 2 },
              { name: "supportingReference", label: "Supporting documentation (reference)", required: true, span: 2 },
            ]}
          />
        </FormPanel>
      )}
      {mayRecord ? (
        <FormPanel title="Record a review (from the adviser's written advice)">
          <p className="mb-3 text-xs text-muted-foreground">
            You may record a review because the founder has granted you the right. Enter only what the adviser&apos;s written advice says, and attach the evidence. The approved values below are filled in from this company&apos;s settings today: confirm them against the advice or correct them (they are ignored for a conflict). The record shows who entered it. Recording a review does not change any setting.
          </p>
          <SmartForm
            columns={2}
            submitLabel="Record review"
            action={recordPolicyReviewAction.bind(null, p.ref)}
            fields={[
              { name: "outcome", label: "Outcome", type: "select", required: true, options: OUTCOMES, span: 2 },
              { name: "reviewerName", label: "Reviewer's name", required: true },
              { name: "reviewerFirm", label: "Reviewer's professional firm", required: true },
              { name: "reviewerCapacity", label: "Reviewer's capacity or qualification", required: true },
              { name: "submittedOn", label: "Date submitted for review", type: "date", required: true },
              { name: "reviewedOn", label: "Date reviewed", type: "date", required: true },
              { name: "approvedWording", label: "Approved policy wording (for an approving outcome)", type: "textarea", span: 2 },
              { name: "requiredAmendments", label: "Required amendments, or the findings of a conflict", type: "textarea", span: 2 },
              ...valueFields(p.fields, p.suggested),
              { name: "evidenceTitle", label: "Evidence: title", required: true },
              { name: "evidenceReference", label: "Evidence: reference (letter, date, reference number)", required: true },
              { name: "evidenceDescription", label: "Evidence: note (optional)", span: 2 },
            ]}
          />
        </FormPanel>
      ) : (
        <p className="text-xs text-muted-foreground">Only people the founder has granted the right can record a review.</p>
      )}
    </>
  );
}
