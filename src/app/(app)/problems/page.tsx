import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { problemsFor } from "@/server/services/problems";
import { countText } from "@/lib/problems";
import { PageHeader, Section } from "@/components/page";

const TONE: Record<string, string> = { CRITICAL: "border-red-300 bg-red-50 text-red-950", WARNING: "border-amber-300 bg-amber-50 text-amber-950", INFO: "border-slate-200 bg-slate-50 text-slate-900" };
const WORD: Record<string, string> = { CRITICAL: "Critical", WARNING: "Warning", INFO: "For information" };

/** Problems (docs/plans/problems-page.md): what is wrong in the setup and the data that will stop or spoil a payroll or an invoice. Read-only; each line says what, how many, and where to fix it. */
export default async function ProblemsPage() {
  const ctx = await requirePage("payroll.view");
  const page = await problemsFor(ctx);
  return (
    <>
      <PageHeader title="Problems" description={page.headline} />
      {page.groups.length === 0 && (
        <Section title="All clear">
          <p className="text-sm">Nothing is blocking your payroll or invoices, and nothing else needs a look. The page reads the payroll rule books, the People check, the open findings on payrolls not yet approved, and locked payrolls waiting to be invoiced.</p>
        </Section>
      )}
      {page.groups.map((g) => (
        <Section key={g.group} title={`${g.title} (${g.rows.length})`}>
          <ul className="space-y-2">
            {g.rows.map((r) => (
              <li key={r.key} className={`rounded border px-3 py-2 text-sm ${TONE[r.severity]}`}>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <strong>{r.title}</strong>
                  <span>{countText(r)}</span>
                  <span className="text-xs">{WORD[r.severity]}</span>
                  {r.ref && <span className="text-xs opacity-70">Reference: {r.ref}</span>}
                </div>
                {r.detail && <p className="mt-0.5 text-xs opacity-90">{r.detail}</p>}
                <Link href={r.fixHref} className="mt-1 inline-block font-medium underline">
                  {r.fixLabel}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </>
  );
}
