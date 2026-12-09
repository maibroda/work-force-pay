import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { getOnboardingSetting, listOnboardingBatches } from "@/server/services/onboarding-batch";
import { Empty, PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { setOnboardingEnabledAction } from "@/app/actions/bulk-onboarding";
import { STATUS_LABEL } from "./status";
import { UploadForm } from "./upload-form";


/** Bulk onboarding: upload one Excel workbook of clients, sites and quota, salary structures and guards. This step stores and CHECKS it; nothing is created in the company until the later posting step. */
export default async function BulkOnboardingPage() {
  const ctx = await requirePage("onboarding.manage");
  const { enabled } = await getOnboardingSetting(ctx);
  const batches = enabled ? await listOnboardingBatches(ctx) : [];
  return (
    <>
      <PageHeader
        title="Bulk onboarding"
        crumbs={[{ href: "/employees", label: "Employees" }]}
        description="Set up clients, sites and quota, salary structures and guards from one Excel workbook. This step stores the file and checks every row, and shows what is wrong. It creates and changes nothing in your company: posting comes later and has to be done by a different person."
      />
      <Section title="The setting">
        <p className="text-sm">
          Bulk onboarding is <b>{enabled ? "switched on" : "switched off"}</b> for your company.
        </p>
        {can(ctx.role, "settings.manage") && (
          <div className="mt-2">
            <ActionButton action={setOnboardingEnabledAction.bind(null, !enabled)} variant="outline" confirm={enabled ? "Switch bulk onboarding off? Uploads already made stay as they are." : "Switch bulk onboarding on?"}>
              {enabled ? "Switch off" : "Switch on"}
            </ActionButton>
          </div>
        )}
      </Section>
      {enabled && (
        <>
          <Section title="Upload and check" description="Download the template, fill it in and upload it as it is. An old or changed template is refused with a message.">
            <p className="mb-3 text-sm">
              <a className="text-primary underline" href="/api/bulk-onboarding/template">
                Download the template (Excel)
              </a>{" "}
              with your company&apos;s grades in the drop-down.
            </p>
            <UploadForm />
          </Section>
          <Section title="Uploads" flush>
            {batches.length === 0 ? (
              <Empty>Nothing has been uploaded yet.</Empty>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Uploaded</TH>
                    <TH>File</TH>
                    <TH>By</TH>
                    <TH>Result</TH>
                    <TH className="text-right">Errors</TH>
                    <TH className="text-right">Warnings</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {batches.map((b) => (
                    <TR key={b.id}>
                      <TD>{fmtDate(b.uploadedAt)}</TD>
                      <TD>{b.fileName}</TD>
                      <TD>{b.uploadedBy}</TD>
                      <TD>
                        <Badge tone={STATUS_LABEL[b.status].tone}>{STATUS_LABEL[b.status].label}</Badge>
                      </TD>
                      <TD className="text-right">{b.errorCount}</TD>
                      <TD className="text-right">{b.warningCount}</TD>
                      <TD>
                        <Link className="text-primary underline" href={`/employees/bulk-onboarding/${b.id}`}>
                          Open
                        </Link>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Section>
        </>
      )}
    </>
  );
}
