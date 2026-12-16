import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { iso } from "@/lib/dates";
import { listPackDrafts, packAvailability } from "@/server/services/statutory-pack";
import { PACK_NAME, REVERIFY_BY, SOURCE_LABELS, reverifyOverdue } from "@/lib/payroll/packs/ng-2026";
import { activatePackDraftAction, loadStarterPackAction } from "@/app/actions/payroll";
import { ActionButton } from "@/components/action-button";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm, type Field } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

export default async function StarterPackPage() {
  const ctx = await requirePage("payroll.view");
  const manage = can(ctx.role, "settings.manage");
  const avail = await packAvailability(ctx);
  const rows = avail.available ? await listPackDrafts(ctx) : [];
  const today = iso(new Date());
  return (
    <>
      <PageHeader title={PACK_NAME} description="Draft and unverified. Nothing here is used for pay: a figure counts only after a person checks it against the official source and creates the rule." />
      <p className="mb-3 text-sm">
        <Link className="text-primary underline" href="/settings/statutory">Back to statutory rules</Link>
      </p>
      {!avail.available && <p className="rounded border px-3 py-2 text-sm">{avail.reason}</p>}
      {avail.available && (
        <p className={`mb-3 rounded border px-3 py-2 text-sm ${reverifyOverdue(today) ? "border-amber-300 bg-amber-50 text-amber-900" : ""}`}>
          {reverifyOverdue(today) ? `The starter pack's figures were due to be checked again by ${REVERIFY_BY}. Check each one against the official source before relying on it.` : `Every figure should be checked again by ${REVERIFY_BY}.`}
        </p>
      )}
      {avail.available && rows.length === 0 && (
        <Section title="Not loaded">
          <p className="mb-3 text-sm">Loading puts the pack&apos;s figures here as drafts, each with its source. It creates no rule and changes no pay. It is safe to do twice.</p>
          {manage ? <ActionButton action={loadStarterPackAction}>Load the {PACK_NAME}</ActionButton> : <p className="text-sm text-muted-foreground">Someone who can change settings loads the pack.</p>}
        </Section>
      )}
      {rows.map((r) => {
        const fields: Field[] = [
          { name: "verifiedBy", label: "Who checked the figures", required: true },
          { name: "verifiedOn", label: "The day they were checked", type: "date", required: true, defaultValue: today },
          { name: "source", label: "What they were checked against (the Act, circular or adviser's schedule)", required: true, span: 2 },
          ...r.draft.needsEntry.map((n): Field => ({ name: `entry_${n.field}`, label: n.label, type: "number", required: true, help: n.hint })),
          ...(r.wouldEndDate.length ? [{ name: "confirmEndDates", label: `I understand this ends ${r.wouldEndDate.map((e) => `the ${e.label}`).join(" and ")} the day before ${r.draft.effectiveFrom}`, type: "checkbox" } as Field] : []),
          ...(r.kind === "PAYROLL" ? [{ name: "confirmProposals", label: "I confirm these values for my company (they are proposals, not law)", type: "checkbox" } as Field] : []),
        ];
        return (
          <Section key={r.kind} title={`${r.name}: ${r.draft.title}`} flush>
            <div className="px-4 py-2 text-sm">
              {r.status === "DRAFT" ? <Badge tone="amber">Draft, unverified</Badge> : <Badge tone="green">Rule created</Badge>} <span className="text-muted-foreground">effective {r.draft.effectiveFrom}, loaded by {r.loadedBy}</span>
            </div>
            <Table>
              <THead>
                <TR>
                  <TH>Figure</TH>
                  <TH>Value</TH>
                  <TH>Where it comes from</TH>
                </TR>
              </THead>
              <TBody>
                {r.draft.figures.map((f) => (
                  <TR key={f.label}>
                    <TD>{f.label}</TD>
                    <TD className="whitespace-normal">{f.value}{f.note ? <span className="block text-xs text-muted-foreground">{f.note}</span> : null}</TD>
                    <TD className="whitespace-normal text-xs">{SOURCE_LABELS[f.source]}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            {r.draft.toConfirm.length > 0 && (
              <ul className="list-disc px-8 py-2 text-sm">
                {r.draft.toConfirm.map((c) => (
                  <li key={c}>To confirm: {c}</li>
                ))}
              </ul>
            )}
            {r.status === "ACTIVATED" && (
              <p className="px-4 py-2 text-sm">
                Checked by {r.verifiedBy} on {r.verifiedOn ? iso(r.verifiedOn) : ""}, against: {r.verifiedSource}.
              </p>
            )}
            {r.status === "DRAFT" && manage && (
              <FormPanel title={r.kind === "TAX" ? "Create the draft PAYE rule" : "Create the rule"}>
                {r.kind === "TAX" && <p className="mb-2 text-xs text-muted-foreground">This saves a switched-off draft. It goes live only after HR and Finance verify it in the statutory rule library.</p>}
                <SmartForm fields={fields} action={activatePackDraftAction.bind(null, r.kind)} submitLabel="Create the rule" />
              </FormPanel>
            )}
          </Section>
        );
      })}
    </>
  );
}
