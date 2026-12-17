import Link from "next/link";
import type { RunReadiness } from "@/server/services/invoice-readiness";

/**
 * What the invoice readiness check found for one locked payroll: ready, nothing to bill, or the reasons Generate or Approve would refuse, each with where it is fixed.
 * Plain text and links, the state is said in words as well as colour.
 */
export function InvoiceReadinessNote({ r }: { r: RunReadiness }) {
  if (r.state === "READY")
    return (
      <p className="mb-2 rounded border border-green-300 bg-green-50 px-2 py-1 text-xs text-green-950">
        <strong>Ready.</strong> Nothing stops {r.clients === 1 ? "this client's invoice" : `these ${r.clients} clients' invoices`} from being generated and posted.
      </p>
    );
  if (r.state === "NOTHING_TO_BILL")
    return (
      <p className="mb-2 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-900">
        <strong>Nothing to bill.</strong> No client charges on this payroll, so there is no invoice to generate.
      </p>
    );
  return (
    <div className="mb-2 rounded border border-red-300 bg-red-50 px-2 py-1 text-xs text-red-950">
      <strong>Cannot be invoiced yet.</strong>
      <ul className="mt-1 space-y-1">
        {r.reasons.map((x) => (
          <li key={x.key}>
            {x.text}{" "}
            <Link href={x.fixHref} className="font-medium underline">
              {x.fixLabel}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
