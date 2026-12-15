import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { payeSetupState } from "@/server/services/paye-setup";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { proposeReleaseAction } from "@/app/actions/rule-library";
import { PayeWizard } from "./paye-wizard";

const Note = ({ children }: { children: React.ReactNode }) => <p className="mb-3 rounded border px-3 py-2 text-sm">{children}</p>;

export default async function SetupPayePage() {
  const ctx = await requirePage("payroll.view");
  const s = await payeSetupState(ctx);
  const manage = can(ctx.role, "settings.manage");
  return (
    <>
      <PageHeader
        title="Set up PAYE"
        description="A guided first PAYE rule: the source, the date, the schedule, a check, a sample month, then a draft that HR and Finance verify before it can be used. No tax figure is built in: you type the schedule from your tax adviser's source."
      />
      {s.kind === "ACTIVE_EXISTS" && (
        <Note>
          This company already has an active PAYE rule. To change it, add a new version on <Link className="underline" href="/settings/statutory">Statutory rules</Link>.
        </Note>
      )}
      {s.kind === "CLIENT" && (
        <Note>
          PAYE rules for this company are published by <strong>{s.bureauName}</strong> from its statutory rule library, so they are not set up here. {s.bureauName} has not published a PAYE rule to this company yet: ask them to publish the verified rule to it.
        </Note>
      )}
      {s.kind === "UNSUPPORTED" && (
        <Note>PAYE rules come from a bureau&apos;s statutory rule library. This company is neither a bureau nor a bureau&apos;s client, so a PAYE rule cannot be set up here.</Note>
      )}
      {s.kind === "READY" && !s.draft && (manage ? <PayeWizard /> : <Note>Only someone with the settings permission can set up the first PAYE rule. Ask them to open this page.</Note>)}
      {s.kind === "READY" && s.draft && (
        <>
          <Section title={`Draft PAYE rule, version ${s.draft.version}, from ${fmtDate(s.draft.effectiveFrom)}`}>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>
                Saved as a draft, switched off. <Badge tone="green">done</Badge>
              </li>
              <li>
                Put forward for verification.{" "}
                {s.draft.release ? <Badge tone="green">done</Badge> : <Badge tone="amber">to do</Badge>}
              </li>
              <li>
                Verified by HR and by Finance (two different people, neither the one who put it forward).{" "}
                {["HR", "FINANCE"].map((slot) => {
                  const sig = s.draft!.release?.signed.find((x) => x.slot === slot);
                  return (
                    <span key={slot} className="mr-2">
                      {slot === "HR" ? "HR" : "Finance"}: {sig ? <Badge tone="green">{sig.name}</Badge> : <Badge tone="amber">waiting</Badge>}
                    </span>
                  );
                })}
              </li>
              <li>
                Published, which switches it on for the bureau and its clients.{" "}
                {s.draft.release?.status === "PUBLISHED" ? <Badge tone="green">done</Badge> : <Badge tone="amber">waiting</Badge>}
              </li>
            </ol>
            {s.draft.release && (
              <p className="mt-3 text-sm">
                <Link className="underline" href={`/bureau/rules/${s.draft.release.id}`}>Open the release</Link> to verify or publish it.
              </p>
            )}
          </Section>
          {!s.draft.release && can(ctx.role, "rules.manage") && (
            <FormPanel title="Put it forward for verification">
              <SmartForm
                columns={2}
                fields={[
                  { name: "rule", label: "Rule", type: "hidden", defaultValue: `TAX:${s.draft.ruleId}` },
                  { name: "summary", label: "What it is and why", required: true, defaultValue: `First PAYE rule, version ${s.draft.version}`, span: 2 },
                  { name: "source", label: "Source (the law, section, gazette or circular)", required: true, defaultValue: s.draft.legalBasis ?? "", span: 2 },
                ]}
                action={proposeReleaseAction}
                submitLabel="Put forward"
              />
            </FormPanel>
          )}
        </>
      )}
    </>
  );
}
