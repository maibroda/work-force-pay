import Link from "next/link";
import type { ProblemGroupRows } from "@/lib/problems";
import { headline } from "@/lib/problems";

/** The dashboard card for the Problems page: one sentence and a link, shown only when there is something to say. Plain text and a link, like "What needs you". */
export function ProblemsCard({ groups }: { groups: ProblemGroupRows[] }) {
  if (!groups.length) return null;
  const blocking = groups.some((g) => g.group !== "WORTH_A_LOOK");
  return (
    <section aria-labelledby="problems-card" className={`no-print mb-4 rounded-md border px-4 py-3 text-sm ${blocking ? "border-red-200 bg-red-50 text-red-950" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
      <h2 id="problems-card" className="mb-1 font-semibold">
        Problems
      </h2>
      <Link href="/problems" className="underline">
        {headline(groups)}
      </Link>
    </section>
  );
}
