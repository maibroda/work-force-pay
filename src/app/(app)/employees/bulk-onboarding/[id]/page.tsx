import Link from "next/link";
import { notFound } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { fmtDate } from "@/lib/dates";
import { BusinessError } from "@/server/services/_base";
import { getOnboardingBatch, listOnboardingIssues, ONBOARDING_SHEETS } from "@/server/services/onboarding-batch";
import { Empty, KV, PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { discardOnboardingAction, postOnboardingAction, recheckOnboardingAction } from "@/app/actions/bulk-onboarding";
import { wageFloorLine } from "@/lib/bulk-onboarding/wage-floor-line";
import { STATUS_LABEL } from "../status";

const SEVERITY_TONE = { ERROR: "red", WARNING: "amber", INFO: "gray" } as const;
const SEVERITY_WORD = { ERROR: "Error", WARNING: "Warning", INFO: "Information" } as const;

/** The result of checking one upload: counts per sheet, every problem with its sheet, row and column, and the files to fix them with. Nothing here posts anything. */
export default async function OnboardingBatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("onboarding.manage");
  const { id } = await params;
  const sp = await searchParams;
  let batch: Awaited<ReturnType<typeof getOnboardingBatch>>;
  try {
    batch = await getOnboardingBatch(ctx, id);
  } catch (e) {
    if (e instanceof BusinessError) notFound();
    throw e;
  }
  const page = Math.max(1, Number(sp.page) || 1);
  const list = await listOnboardingIssues(ctx, id, { sheet: sp.sheet, severity: sp.severity, page });
  const status = STATUS_LABEL[batch.status];
  const wageLine = wageFloorLine(batch.summary?.wageFloor);
  const sheets = batch.summary?.sheets ?? {};
  const qs = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ sheet: sp.sheet, severity: sp.severity, ...over })) if (v) p.set(k, v);
    const s = p.toString();
    return `/employees/bulk-onboarding/${id}${s ? `?${s}` : ""}`;
  };
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const mayPost = can(ctx.role, "onboarding.post") && can(ctx.role, "client.manage") && can(ctx.role, "structure.manage");
  const ownUpload = batch.uploadedByUserId === ctx.userId;
  const canPostNow = (batch.status === "READY" || batch.status === "POST_FAILED") && mayPost && !ownUpload;
  const plan = batch.plan;
  const KINDS: Array<[string, string]> = [["clients", "Clients"], ["contracts", "Contracts"], ["sites", "Sites"], ["quotas", "Site quota rows"], ["structures", "Salary structures (one for each client and grade)"]];
  return (
    <>
      <PageHeader
        title={batch.fileName}
        crumbs={[{ href: "/employees", label: "Employees" }, { href: "/employees/bulk-onboarding", label: "Bulk onboarding" }]}
        description="What the check found in this upload. Checking creates and changes nothing in your company. Fix the workbook, upload it again, and check until there are no errors; then a different person posts the setup sheets."
      />
      <Section title="Result">
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <Badge tone={status.tone}>{status.label}</Badge>
          <Badge tone={batch.errorCount ? "red" : "green"}>{batch.errorCount} errors</Badge>
          <Badge tone={batch.warningCount ? "amber" : "gray"}>{batch.warningCount} warnings</Badge>
          {batch.overQuotaSites > 0 && <Badge tone="amber">{batch.overQuotaSites} site(s) over quota by {batch.overQuotaGuards} guard(s) in all</Badge>}
        </div>
        <KV
          items={[
            ["Uploaded", `${fmtDate(batch.uploadedAt)} by ${batch.uploadedBy}`],
            ["Last checked", batch.checkedAt ? `${fmtDate(batch.checkedAt)} (${batch.checkCount} time${batch.checkCount === 1 ? "" : "s"})` : "Not yet"],
            ["Template version", batch.templateVersion ?? "Not known"],
            ["Stored file removed on", batch.status === "DISCARDED" ? "Discarded" : fmtDate(batch.retainUntil)],
          ]}
        />
        {wageLine && <p className="mt-3 rounded bg-gray-50 px-3 py-2 text-sm text-gray-800" data-testid="wage-floor-line">{wageLine}</p>}
        {batch.issuesTruncated && <p className="mt-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">There are more problems than are listed (the list stops at 10,000). Fix these, upload again, and the rest will be listed.</p>}
        {batch.status !== "DISCARDED" && (
          <div className="mt-4 flex flex-wrap gap-2">
            {batch.status !== "POSTING" && batch.status !== "SETUP_POSTED" && <ActionButton action={recheckOnboardingAction.bind(null, id)} variant="outline">Check again</ActionButton>}
            <a className="inline-flex h-9 items-center rounded-md border px-3 text-sm" href={`/api/bulk-onboarding/${id}/report?format=csv`}>Download the problems (CSV)</a>
            <a className="inline-flex h-9 items-center rounded-md border px-3 text-sm" href={`/api/bulk-onboarding/${id}/report?format=xlsx`}>Download the rows to fix (Excel)</a>
            <ActionButton action={discardOnboardingAction.bind(null, id)} variant="outline" confirm="Discard this upload? The stored file is deleted. The record and its list of problems stay.">Discard</ActionButton>
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">The rows-to-fix file shows a NIN or an account number by its last four digits only. Posting has to be done by a different person from the one who uploaded.</p>
      </Section>
      {plan && batch.status !== "DISCARDED" && batch.status !== "UNREADABLE" && (
        <Section title={batch.postSummary ? "Posted: what was made" : "What posting would make"} flush>
          <Table>
            <THead>
              <TR>
                <TH>Kind</TH>
                <TH className="text-right">In the file</TH>
                <TH className="text-right">{batch.postSummary ? "Made" : "Would make"}</TH>
                <TH className="text-right">Already there (left as it is)</TH>
              </TR>
            </THead>
            <TBody>
              {KINDS.map(([k, label]) => {
                const c = plan.counts[k as keyof typeof plan.counts];
                const post = batch.postSummary?.kinds[k];
                return (
                  <TR key={k}>
                    <TD>{label}</TD>
                    <TD className="text-right">{c.file}</TD>
                    <TD className="text-right">{post ? post.created : c.create}</TD>
                    <TD className="text-right">{post ? post.exists : c.exists}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          {batch.postSummary && <p className="border-t px-3 py-2 text-sm">{batch.postSummary.balanced ? "Reconciled: every row in the file is accounted for (made, or already there)." : "Not reconciled: made plus already-there does not equal the rows in the file. Do not rely on this posting; tell your administrator."}</p>}
          {plan.notPosted.length > 0 && (
            <div className="border-t px-3 py-3 text-sm">
              <p className="font-medium">In the file but NOT posted</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {plan.notPosted.map((n) => (
                  <li key={n.code}>
                    <span className="font-medium">{n.sheet}</span> ({n.rows.length} row{n.rows.length === 1 ? "" : "s"}): {n.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="border-t px-3 py-3 text-sm">
            <p className="text-muted-foreground">Salary structures are made as drafts; someone with the salary structure right activates them. Anything already in your company is never changed. No employee, pay rate or payroll figure is touched.</p>
            {batch.postError && <p className="mt-2 rounded bg-red-50 px-3 py-2 text-red-900">Posting stopped: {batch.postError} The clients already posted stay; posting again carries on with the rest.</p>}
            {batch.postedAt && <p className="mt-2">Posted {fmtDate(batch.postedAt)} by {batch.postedBy}.</p>}
            {(batch.status === "READY" || batch.status === "POST_FAILED") && (
              <div className="mt-3">
                {canPostNow ? (
                  <ActionButton action={postOnboardingAction.bind(null, id)} confirm="Post the setup sheets to your company now? Clients, contracts, sites, site quota and draft salary structures will be made. Anything already there is left alone.">
                    {batch.status === "POST_FAILED" ? "Post again (carry on)" : "Post the setup sheets"}
                  </ActionButton>
                ) : (
                  <p className="text-muted-foreground">{ownUpload ? "You uploaded this file, so a different person has to post it." : "Posting needs the rights to post onboarding, manage clients and manage salary structures."}</p>
                )}
              </div>
            )}
          </div>
        </Section>
      )}
      <Section title="Rows by sheet" flush>
        <Table>
          <THead>
            <TR>
              <TH>Sheet</TH>
              <TH className="text-right">Rows</TH>
              <TH className="text-right">Would create</TH>
              <TH className="text-right">Would update</TH>
              <TH className="text-right">Errors</TH>
              <TH className="text-right">Warnings</TH>
            </TR>
          </THead>
          <TBody>
            {ONBOARDING_SHEETS.map((s) => {
              const c = sheets[s];
              return (
                <TR key={s}>
                  <TD>{s}</TD>
                  <TD className="text-right">{c?.rows ?? 0}</TD>
                  <TD className="text-right">{c?.create ?? 0}</TD>
                  <TD className="text-right">{c?.update ?? 0}</TD>
                  <TD className="text-right">{c?.errors ?? 0}</TD>
                  <TD className="text-right">{c?.warnings ?? 0}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </Section>
      <Section title={`Problems (${list.total})`} flush>
        <div className="flex flex-wrap gap-3 border-b px-3 py-2 text-sm">
          <span className="text-muted-foreground">Show:</span>
          {[["", "All"], ["ERROR", "Errors"], ["WARNING", "Warnings"], ["INFO", "Information"]].map(([v, label]) => (
            <Link key={label} className={(sp.severity ?? "") === v ? "font-semibold underline" : "text-primary underline"} href={qs({ severity: v || undefined, page: undefined })}>{label}</Link>
          ))}
          <span className="ml-4 text-muted-foreground">Sheet:</span>
          {[["", "All"], ...ONBOARDING_SHEETS.map((s) => [s, s])].map(([v, label]) => (
            <Link key={label} className={(sp.sheet ?? "") === v ? "font-semibold underline" : "text-primary underline"} href={qs({ sheet: v || undefined, page: undefined })}>{label}</Link>
          ))}
        </div>
        {list.total === 0 ? (
          <Empty>{batch.status === "READY" ? "No problems found." : "Nothing to show for this filter."}</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Sheet</TH>
                <TH>Row</TH>
                <TH>Column</TH>
                <TH>Kind</TH>
                <TH>What is wrong</TH>
              </TR>
            </THead>
            <TBody>
              {list.issues.map((i) => (
                <TR key={i.id}>
                  <TD>{i.sheet}</TD>
                  <TD>{i.row || "-"}</TD>
                  <TD>{i.column ?? ""}</TD>
                  <TD><Badge tone={SEVERITY_TONE[i.severity]}>{SEVERITY_WORD[i.severity]}</Badge></TD>
                  <TD>{i.message}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {pages > 1 && (
          <div className="flex items-center gap-3 border-t px-3 py-2 text-sm">
            {page > 1 && <Link className="text-primary underline" href={qs({ page: String(page - 1) })}>Previous</Link>}
            <span>Page {page} of {pages}</span>
            {page < pages && <Link className="text-primary underline" href={qs({ page: String(page + 1) })}>Next</Link>}
          </div>
        )}
      </Section>
    </>
  );
}
